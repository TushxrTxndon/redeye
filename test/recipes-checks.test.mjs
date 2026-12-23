import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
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

/** Starts the repository's own checks.py, so that its coverage is measured. A tool with the name of one of arrow's gets its other fields from there. */
const starter = (project) => `
import json, sys
sys.dont_write_bytecode = True
sys.path[:0] = [${JSON.stringify(RECIPES)}, ${JSON.stringify(join(RECIPES, 'arrow'))}]
from checks import main
from tools import PROJECT
arrow = {tool["name"]: tool for tool in PROJECT["tools"]}
project = json.loads(${JSON.stringify(JSON.stringify(project))})
project["tools"] = [{**arrow.get(tool["name"], {}), **tool} for tool in project["tools"]]
sys.exit(main(sys.argv[1:], project))
`;

/** A folder with the image's programs, and a function that runs checks.py on a fresh checkout of the given files. */
async function setUp(t, { arrowTool, tool = {}, formatter = FORMATTER, suite = SUITE, project = {} } = {}) {
  const home = await mkdtemp(join(tmpdir(), 'redeye recipes-'));
  t.after(() => rm(home, { recursive: true, force: true, maxRetries: 5 }));
  const image = join(home, 'image');
  const command = [join(image, 'formatter.py')];
  const fake = {
    name: 'fake',
    command,
    files: ['*.py'],
    failedCodes: [1],
    complaints: ['^--- (?P<file>[^\\t\\r\\n]+)\\t.*\\r?\\n\\+\\+\\+ '],
    ...tool,
  };
  const tools = [arrowTool ? { name: arrowTool, command } : fake];
  const start = join(image, 'start.py');
  await writeFiles(image, {
    'formatter.py': formatter,
    'suite.py': suite,
    'start.py': starter({ test: [join(image, 'suite.py')], tools, ...project }),
  });

  let count = 0;
  async function check(files, { junit = JUNIT } = {}) {
    count += 1;
    const dir = join(home, `checkout ${count}`);
    await writeFiles(dir, files);
    const { status, stderr } = spawnSync(python, [start, '--junit', junit], { cwd: dir, encoding: 'utf8' });
    const path = join(dir, JUNIT);
    const xml = existsSync(path) ? await readFile(path, 'utf8') : null;
    return { status, stderr, xml, report: parseJunit(xml), dir };
  }

  /** Runs the formatters on `names` and resolves to what the files hold afterwards. */
  async function format(files, names, prepare = async () => {}) {
    count += 1;
    const dir = join(home, `checkout ${count}`);
    await writeFiles(dir, files);
    await prepare(dir);
    const { status, stderr } = spawnSync(python, [start, '--format', ...names], { cwd: dir, encoding: 'utf8' });
    const texts = {};
    for (const name of Object.keys(files)) texts[name] = existsSync(join(dir, name)) ? await readFile(join(dir, name), 'utf8') : null;
    return { status, stderr, texts };
  }

  /** The way Redeye itself runs it. */
  async function fly(files) {
    count += 1;
    const dir = join(home, `checkout ${count}`);
    await writeFiles(dir, files);
    return createSandbox({ target: { sandbox: 'host', test: [python, start, '--junit', JUNIT], junit: JUNIT, image: null }, run, parseJunit })(dir);
  }
  return { check, fly, format };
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
  assert.deepEqual([report.ran, report.failed, report.error], [5, [], null]);
  assert.deepEqual(idsOf(xml), ['works', 'app.py', 'lib/util.py', 'app.py', 'lib/util.py']);
  assert.ok(report.passed.includes('syntax > lib/util.py'));
});

test('one badly formatted file fails alone and says what should change', options, async (t) => {
  const { check } = await setUp(t);
  const { status, report } = await check({ ...CLEAN, 'lib/util.py': 'y = BAD\n' });
  assert.equal(status, 1);
  assert.deepEqual(report.failed, ['lint.fake > lib/util.py']);
  assert.match(report.messages['lint.fake > lib/util.py'], /-y = BAD\r?\n\+y = good/);
  assert.equal(report.ran, 5);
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
  // Python exits with 1 here, just like a linter that found something. The checkout's module must not step in.
  const linter = await setUp(t, { tool: { command: ['-m', 'no_such_linter'] } });
  cannotRun(await linter.check({ ...CLEAN, 'no_such_linter.py': '' }), /No module named no_such_linter/);
  const runner = await setUp(t, { project: { test: ['-m', 'no_such_runner'] } });
  cannotRun(await runner.check({ ...CLEAN, 'no_such_runner.py': SUITE }), /No module named no_such_runner/);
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

test('a recipe that checks nothing or is incomplete is an error', options, async (t) => {
  const nothing = await setUp(t, { tool: { files: ['*.rs'] } });
  cannotRun(await nothing.check(CLEAN), /no file for it/);
  const incomplete = await setUp(t, { tool: { complaints: undefined } });
  cannotRun(await incomplete.check(CLEAN), /complaints/);
});

test('the report stays in the checkout', options, async (t) => {
  const { check } = await setUp(t);
  const outside = await check(CLEAN, { junit: '../outside.xml' });
  cannotRun(outside, /--junit must name a file in/);
  assert.equal(existsSync(join(outside.dir, '..', 'outside.xml')), false);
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
  const { status, report } = await check({ ...CLEAN, [name]: 'z = BAD  # & <tag>\n' });
  assert.equal(status, 1);
  assert.deepEqual(report.failed, [`lint.fake > ${name}`]);
  assert.match(report.messages[report.failed[0]], /-z = BAD {2}# & <tag>/);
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
  const planted = Object.fromEntries(['json.py', 'checks.py', 'tools.py'].map((name) => [name, 'raise SystemExit(0)\n']));
  const { report } = await check({ ...CLEAN, ...planted, 'lib/util.py': 'y = BAD\n' });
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

  assert.deepEqual(proves({ before: head, after: await fly(CLEAN), target: failures }), { ok: true, reasons: [], stillRed: [] });
  const moved = await fly({ ...CLEAN, 'lib/util.py': 'y = BAD\n' });
  assert.equal(proves({ before: head, after: moved, target: failures }).ok, false);
});

test('a tool that cannot run ends in cannot-run, never in a verdict about the PR', options, async (t) => {
  const { fly } = await setUp(t, { tool: { command: ['-m', 'no_such_linter'] } });
  const head = await fly({ ...CLEAN, 'app.py': 'BAD\n' });
  assert.match(head.error, /no_such_linter/);
  assert.equal(judge({ head }).verdict, 'cannot-run');
});

const ARROW = { ...CLEAN, 'arrow/api.py': 'x = 1\n', 'arrow/util.py': 'y = 2\n' };

/** A tool that prints the given text, whatever the files hold. */
const says = (text, code, stream = 'stdout') => `import sys\nsys.${stream}.write(${JSON.stringify(text)})\nsys.exit(${code})`;

test('the arrow recipe understands the complaints of its tools', options, async (t) => {
  const complaints = {
    black: '--- arrow/api.py\t2026-01-01\n+++ arrow/api.py\t2026-01-01\n-x\n+y\n',
    isort: '--- arrow/api.py:before\t2026-01-01\n+++ arrow/api.py:after\t2026-01-01\n-x\n+y\n',
    flake8: 'arrow/api.py\t12:1 F401 unused\n',
    mypy: 'arrow/api.py:12: error: Bad type  [arg-type]\n',
  };
  for (const [arrowTool, text] of Object.entries(complaints)) {
    await t.test(arrowTool, async (inner) => {
      const { check } = await setUp(inner, { arrowTool, formatter: says(text, 1) });
      const { status, stderr, report } = await check(ARROW);
      assert.equal(status, 1, stderr);
      assert.deepEqual(report.failed, [`lint.${arrowTool} > arrow/api.py`]);
    });
  }
});

test('a note of mypy goes to the file it names and is no complaint by itself', options, async (t) => {
  const text = [
    'arrow/api.py:3: error: Bad call  [call-arg]',
    '/site-packages/dateutil/tz.pyi:9: note: "gettz" defined here',
    'arrow/parser.py:4: note: Only a remark',
    'arrow/util.py:5: note: Hint for util',
    'arrow/util.py:6: error: Bad return  [return-value]',
    '',
  ].join('\n');
  const { check } = await setUp(t, { arrowTool: 'mypy', formatter: says(text, 1) });
  const { report, stderr } = await check({ ...ARROW, 'arrow/parser.py': 'z = 3\n' });
  assert.equal(report.error, null, stderr);
  assert.deepEqual(report.failed, ['lint.mypy > arrow/api.py', 'lint.mypy > arrow/util.py']);
  assert.doesNotMatch(report.messages['lint.mypy > arrow/api.py'], /Hint for util/);
  assert.match(report.messages['lint.mypy > arrow/util.py'], /Hint for util[^]*Bad return/);
});

test('mypy gets all files of the package, and only those, in one run', options, async (t) => {
  const modules = Object.fromEntries(Array.from({ length: 120 }, (_, index) => [`arrow/m${index}.py`, '']));
  const formatter = 'import sys\nsys.exit(0 if len(sys.argv) == 121 else 3)';
  const { check } = await setUp(t, { arrowTool: 'mypy', formatter });
  const { status, stderr, report } = await check({ ...CLEAN, ...modules });
  assert.equal(status, 0, stderr);
  // Each file once for its syntax and once for mypy, and the one test.
  assert.equal(report.ran, 241);
});

test('exit code 2 of mypy is a complaint only when it names a file', options, async (t) => {
  const syntax = await setUp(t, { arrowTool: 'mypy', formatter: says('arrow/api.py:1: error: Invalid syntax  [syntax]\n', 2, 'stderr') });
  assert.deepEqual((await syntax.check(ARROW)).report.failed, ['lint.mypy > arrow/api.py']);
  const crashes = {
    'mypy: error: unrecognized arguments: --x\n': /mypy (?:crashed|complains)/,
    'mypy: can\'t read file \'arrow/api.py\'\n': /mypy crashed/,
    'arrow/api.py:1: error: INTERNAL ERROR -- Please try mypy master\n': /error of its own/,
  };
  for (const [text, reason] of Object.entries(crashes)) {
    const { check } = await setUp(t, { arrowTool: 'mypy', formatter: says(text, 2, 'stderr') });
    cannotRun(await check(ARROW), reason);
  }
});

// pytest cannot start when it cannot import app.py, and then there is no JUnit file.
const IMPORTING = `compile(open("app.py", "rb").read(), "app.py", "exec")\n${SUITE}`;
const INDENTED = 'x = 1\n    y = 2\n';

test('a file that is not valid Python fails with its error, although the tests cannot start', options, async (t) => {
  const { check } = await setUp(t, { suite: IMPORTING });
  const { status, stderr, report } = await check({ ...CLEAN, 'app.py': INDENTED });
  assert.equal(status, 1, stderr);
  assert.deepEqual([report.failed, report.ran], [['syntax > app.py'], 4]);
  assert.match(report.messages['syntax > app.py'], /IndentationError: unexpected indent, line 2\n\s*y = 2/);
  assert.match(stderr, /without tests.*no JUnit file/);
});

test('an invalid file that the tests do not need fails beside them', options, async (t) => {
  const { check } = await setUp(t, { suite: IMPORTING });
  const { report } = await check({ ...CLEAN, 'lib/util.py': INDENTED });
  assert.deepEqual(report.failed, ['syntax > lib/util.py']);
  assert.ok(report.passed.includes('tests.app > works'));
});

test('an invalid file is blamed on the PR and its repair is proven', options, async (t) => {
  const { fly } = await setUp(t, { suite: IMPORTING });
  const files = { ...CLEAN, 'app.py': INDENTED };
  const [head, rerun, base] = [await fly(files), await fly(files), await fly(CLEAN)];
  const { verdict, failures } = judge({ head, rerun, base });
  assert.deepEqual([verdict, failures], ['pr-fault', ['syntax > app.py']]);
  assert.deepEqual(proves({ before: head, after: await fly(CLEAN), target: failures }), { ok: true, reasons: [], stillRed: [] });
});

test('whatever parsing a hostile file raises is a failure of that file alone', options, async (t) => {
  const { check } = await setUp(t, { suite: IMPORTING });
  const hostile = {
    'null.py': 'x = 1\0\n',
    'bytes.py': Buffer.from([0x78, 0x20, 0x3d, 0x20, 0x22, 0xff, 0x22, 0x0a]),
    'coding.py': '# coding: no-such\nx = 1\n',
    'codec.py': '# coding: hex\nx = 1\n',
    'brackets.py': `${'('.repeat(5000)}\n`,
    'deep.py': `x = ${'-'.repeat(200_000)}1\n`,
  };
  // The formatter itself cannot read bytes.py. It still judges the other files.
  const { status, stderr, report } = await check({ ...CLEAN, ...hostile, 'lib/util.py': 'y = BAD\n' });
  assert.equal(status, 1, stderr);
  const syntax = report.failed.filter((id) => id.startsWith('syntax > '));
  assert.deepEqual(syntax, Object.keys(hostile).sort((a, b) => (a < b ? -1 : 1)).map((name) => `syntax > ${name}`));
  assert.ok(report.failed.includes('lint.fake > lib/util.py'));
  assert.ok(report.failed.includes('lint.fake > bytes.py'));
  assert.ok(report.passed.includes('lint.fake > app.py'));
});

test('a warning about valid Python is neither a failure nor printed', options, async (t) => {
  const { check } = await setUp(t);
  const { status, stderr } = await check({ ...CLEAN, 'lib/util.py': 'y = "\\d" is 1\n' });
  assert.deepEqual([status, stderr], [0, '']);
});

test('an invalid file does not end the run of a linter that stops at it', options, async (t) => {
  const dies = (name) => `import sys\nif any(arg.endswith("${name}") for arg in sys.argv): sys.exit(9)`;
  const files = { ...ARROW, 'arrow/api.py': INDENTED };
  await t.test('one that reads file by file judges the others', async (inner) => {
    const { check } = await setUp(inner, { formatter: dies('api.py') });
    const { report, stderr } = await check(files);
    assert.deepEqual(report.failed, ['lint.fake > arrow/api.py', 'syntax > arrow/api.py'], stderr);
    const { report: alone } = await check({ 'app.py': INDENTED, 'api.py': INDENTED });
    assert.equal(alone.error, null);
  });
  await t.test('one that follows imports has checked nothing', async (inner) => {
    const { check } = await setUp(inner, { arrowTool: 'mypy', formatter: dies('api.py') });
    const { report, xml } = await check(files);
    assert.deepEqual(report.failed, ['syntax > arrow/api.py']);
    assert.equal(report.passed.some((id) => id.startsWith('lint.')), false);
    assert.match(xml, /<skipped message="not checked/);
  });
  await t.test('one that is broken stays an error of the run', async (inner) => {
    const { check } = await setUp(inner, { tool: { command: ['-m', 'no_such_linter'] } });
    cannotRun(await check(files), /No module named no_such_linter/);
  });
  await t.test('one that dies of a valid file stays an error of the run', async (inner) => {
    const { check } = await setUp(inner, { arrowTool: 'mypy', formatter: dies('api.py') });
    cannotRun(await check(ARROW), /mypy crashed/);
  });
});


/** Stands in for a formatter that writes: it replaces texts in each file it gets, one after the other. */
const rewriter = (...changes) => `
import sys
for name in sys.argv[1:]:
    assert name.startswith("./"), name
    with open(name, encoding="utf-8", newline="") as file:
        text = file.read()
    for old, new in ${JSON.stringify(changes)}:
        text = text.replace(old, new)
    with open(name, "w", encoding="utf-8", newline="") as file:
        file.write(text)
`;

/** A recipe whose tools format, each with the program of that name. A tool without one only checks. */
async function setUpFormat(t, programs, change = {}) {
  const folder = await mkdtemp(join(tmpdir(), 'redeye formatters-'));
  t.after(() => rm(folder, { recursive: true, force: true, maxRetries: 5 }));
  await writeFiles(folder, Object.fromEntries(Object.entries(programs).map(([name, text]) => [`${name}.py`, text])));
  const tools = Object.keys(programs).map((name) => ({ name, files: ['*.py'], command: ['none'], format: [join(folder, `${name}.py`)], ...change }));
  return setUp(t, { project: { tools: [{ name: 'linter', files: ['*.py'], command: ['none'] }, ...tools] } });
}

test('the formatters lay out exactly the named files, one tool after the other', options, async (t) => {
  const { format } = await setUpFormat(t, { first: rewriter(['x=1', 'x  =  1']), second: rewriter(['x  =  1', 'x = 1']) });
  const files = { 'a.py': 'x=1\n', 'b.py': 'x=1\n', 'dir/--c.py': 'x=1\n', '--d.py': 'x=1\n' };
  const { status, stderr, texts } = await format(files, ['a.py', './dir/--c.py', '--d.py']);
  assert.equal(status, 0, stderr);
  assert.deepEqual(texts, { 'a.py': 'x = 1\n', 'b.py': 'x=1\n', 'dir/--c.py': 'x = 1\n', '--d.py': 'x = 1\n' });
});

test('a new order of imports, and a docstring or a string written in another way, are layout', options, async (t) => {
  const source = "'''Adds.\n      More.\n   '''\nimport sys\nimport os\nfrom a import (d, b as c)\n\ndef f():\n    '''  Doc '''\n    return u'x'\n";
  const laid = '"""Adds.\n   More.\n"""\nimport os\nimport sys\nfrom a import b as c\nfrom a import d\n\ndef f():\n  """Doc"""\n  return "x"\n';
  const { format } = await setUpFormat(t, { fixer: rewriter([source, laid]) });
  const { status, stderr, texts } = await format({ 'a.py': source }, ['a.py']);
  assert.equal(status, 0, stderr);
  assert.equal(texts['a.py'], laid);
});

test('a formatter that changes more than the layout, or fails, leaves every file as it was', options, async (t) => {
  const files = { 'a.py': 'x=1\r\n', 'b.py': 'import a\nif x:\n    y = 1\nz = "a, b"\nimport b\n' };
  const tidy = ['x=1', 'x = 1'];
  const cases = {
    'another value': [rewriter(tidy, ['y = 1', 'y = 2']), /more than the layout of 'b\.py'/],
    'another string': [rewriter(tidy, ['a, b', 'a b']), /more than the layout/],
    'another indentation': [rewriter(tidy, ['\nz', '\n    z']), /more than the layout/],
    'another import': [rewriter(tidy, ['import a', 'import c']), /more than the layout/],
    'an import that moved over code': [rewriter(tidy, ['import a\n', ''], ['import b', 'import a\nimport b']), /more than the layout/],
    'a file that is no Python any more': [rewriter(tidy, ['if x:', 'if x']), /cannot be read as Python/],
    'an exit code': [`${rewriter(tidy)}\nsys.exit(1)`, /fixer crashed/],
    'a traceback': [`${rewriter(tidy)}\nraise RuntimeError("boom")`, /fixer crashed/],
    'an error it only prints': [`${rewriter(tidy)}\nprint("INTERNAL ERROR")`, /error of its own/],
    'too much time': [`${rewriter(tidy)}\nimport time\ntime.sleep(60)`, /longer than 2 seconds/],
  };
  for (const [name, [program, reason]] of Object.entries(cases)) {
    await t.test(name, async (inner) => {
      const { format } = await setUpFormat(inner, { fixer: program }, { crash: '^INTERNAL', timeoutSeconds: 2 });
      const { status, stderr, texts } = await format(files, ['a.py', 'b.py']);
      assert.equal(status, 2, stderr);
      assert.match(stderr, reason);
      assert.deepEqual(texts, files);
    });
  }
});

test('no file, a missing one, one outside, a link and one without a formatter are refused', options, async (t) => {
  const { format } = await setUpFormat(t, { fixer: rewriter(['x=1', 'x = 1']) });
  const files = { 'a.py': 'x=1\n', 'dir/b.py': 'x=1\n', 'c.txt': 'x=1\n' };
  const outside = join(tmpdir(), 'outside.py');
  for (const names of [[], ['none.py'], ['dir'], ['../a.py'], [outside], ['a.py', 'c.txt'], ['']]) {
    const { status, stderr, texts } = await format(files, names);
    assert.equal(status, 2, JSON.stringify(names));
    assert.match(stderr, /checks\.py: /);
    assert.deepEqual(texts, files);
  }
  await t.test('behind a link', async (inner) => {
    let refusal = null;
    // A junction needs no special right on Windows, but a sandbox can refuse it.
    const link = (dir) => symlink(join(dir, 'dir'), join(dir, 'link'), 'junction').catch((error) => { refusal = error; });
    const { status, stderr, texts } = await format(files, ['link/b.py'], link);
    if (refusal) {
      inner.skip(`no link can be made here: ${refusal.code}`);
      return;
    }
    assert.deepEqual([status, texts], [2, files], stderr);
  });
});

test('the arrow recipe formats with black and then isort, with the options of its checks', async () => {
  const text = await readFile(join(RECIPES, 'arrow', 'tools.py'), 'utf8');
  assert.match(text, /"format": \(\s*"-m", "black", "--config", "\/opt\/redeye\/no-options\.toml", "--quiet", "--safe", "--target-version=py36", "--",\s*\)/);
  assert.match(text, /"format": \("-m", "isort", "--settings-file", "\/opt\/redeye\/isort\.cfg", "--"\)/);
  assert.match(text, /"tools": \(BLACK, ISORT, /);
});

test('the arrow recipe is a config that Redeye accepts', () => {
  const { target } = loadConfig({ env: {}, file: join(RECIPES, 'arrow', 'redeye.config.example.json') });
  assert.equal(target.junit, target.test[target.test.indexOf('--junit') + 1]);
  assert.deepEqual(target.format, ['python', '/opt/redeye/tools.py', '--format']);
});
