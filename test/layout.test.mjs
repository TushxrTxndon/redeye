import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDiff } from '../src/guards.mjs';
import { checkEdits, checkFix, isLayoutOnly } from '../src/layout.mjs';

const PATH = 'tests/test_add.py';
const fileOf = (removed, added, extra = {}) => ({ path: PATH, oldPath: PATH, binary: false, mode: '100644', removed, added, ...extra });
const same = (removed, added) => isLayoutOnly([fileOf(removed.split('\n'), added.split('\n'))]);

for (const [title, removed, added] of [
  ['a call that is spread over several lines', 'x = f(a, b)', 'x = f(\n    a,\n    b,\n)'],
  ['white space around an operator', 'x=a+b', 'x = a + b'],
  ['blank lines', 'a\nb', 'a\n\n\nb'],
  ['a line that was joined with a backslash', 'x = a + \\\n    b', 'x = (\n    a + b\n)'],
  ['the kind of quotes', "x = 'a' + ''", 'x = "a" + ""'],
  ['quotes that need no backslash any more', String.raw`x = 'it\'s'`, `x = "it's"`],
  ['a docstring with other quotes and another indentation', "'''Adds.\n      More.\n   '''", '"""Adds.\n    More.\n    """'],
  ['the end of a docstring that begins outside of the diff', 'It adds, (always)   """\nx = f(a)', 'It adds, (always)"""\nx = f(\n    a\n)'],
  ['an apostrophe in a comment or a docstring', "It's one  \n#it's", "It's one\n# it's"],
  ['line ends of Windows', 'x = 1\r\ny = 2\r', 'x = 1\ny = 2'],
  ['the order of imports', 'import sys\nimport os\nfrom b import c', 'from b import c\nimport os\nimport sys'],
  ['the order of names in an import', 'from a import d, b as c  # why', 'from a import b as c, d  # why'],
  ['an import that is spread over several lines', 'from a import d, c, b', 'from a import (\n    b,\n    c,  \n    d,\n)'],
  ['an import that is joined with a backslash', 'from a import d, \\\n    b', 'from a import b, d'],
  ['one import that became two', 'import sys, os', 'import os\nimport sys'],
  ['a name that moved within an import whose head did not change', '    Arrow,', '    Arrow,'],
]) {
  test(`only layout: ${title}`, () => assert.equal(same(removed, added), true));
}

for (const [title, removed, added] of [
  ['another name', 'x = f(a)', 'x = f(b)'],
  ['another order of arguments', 'x = f(a, b)', 'x = f(b, a)'],
  ['a line less', 'assert a\nassert b', 'assert a'],
  ['a comma in a string', 'x = "1,000"', 'x = "1000"'],
  ['a space in a string', 'x = "a b"', 'x = "ab"'],
  ['a bracket in a long string', 'x = """a (b)"""', 'x = """a b"""'],
  ['a comma in a long string that goes on outside of the diff', 'x = """a, b', 'x = """a b'],
  ['a string that is closed', 'x = "a', 'x = "a"'],
  ['a backslash within a line', String.raw`x = "\n"`, 'x = "n"'],
  ['a comment that is gone', 'x = 1  # noqa', 'x = 1'],
  ['a comment that says something else', '# one', '# two'],
  ['code that became a comment', 'assert a', '# assert a'],
  ['another module', 'from a import x\nfrom b import y', 'from a import y\nfrom b import x'],
  ['another alias', 'import a as b', 'import a as c'],
  ['an import less', 'import a\nimport b', 'import a'],
  ['a comment that moved to another import', 'import a  # noqa\nimport b', 'import a\nimport b  # noqa'],
  ['code behind an import', 'import a; f()\nimport b', 'import b\nimport a; g()'],
  ['statements that only look like names', 'from a import (\n    b,\n)\nx,\ny', 'from a import (\n    b,\n)\ny,\nx'],
  ['names whose import is not in the diff', '    b,\n    a,', '    a,\n    b,'],
  ['an import that does not end in the diff', 'from a import (\n    c,\n    b,', 'from a import (\n    b,\n    c,'],
]) {
  test(`more than layout: ${title}`, () => assert.equal(same(removed, added), false));
}

test('a new, deleted, renamed or binary file is never layout only, and neither is a diff without a line', () => {
  const lines = [['x=1'], ['x = 1']];
  assert.equal(isLayoutOnly([fileOf(...lines)]), true);
  for (const extra of [{ oldPath: null }, { path: null }, { oldPath: 'tests/test_old.py' }, { binary: true }]) {
    assert.equal(isLayoutOnly([fileOf(...lines, extra)]), false, JSON.stringify(extra));
  }
  assert.equal(isLayoutOnly([fileOf([], [], { mode: '100755' })]), false, 'only the mode changed');
  assert.equal(isLayoutOnly([]), false);
  assert.equal(isLayoutOnly([fileOf(...lines), fileOf(['a'], ['b'])]), false, 'every file counts');
});

test('lines of 200,000 characters are read in a moment', () => {
  const startedAt = Date.now();
  const long = 200_000;
  for (const text of [
    'a'.repeat(long), ' '.repeat(long), 'a '.repeat(long / 2), '('.repeat(long), '\\'.repeat(long), "'".repeat(long), '"a'.repeat(long / 2),
    `"${'\\"'.repeat(long / 2)}`, '#'.repeat(long), `from ${'.'.repeat(long)}`, `import ${'a, '.repeat(long / 4)}b`, `import a${' '.repeat(long)}b`,
    'import a \\\n'.repeat(long / 10), 'from a import (\n'.repeat(long / 10), '"""\'\'\'\n'.repeat(long / 10),
  ]) assert.equal(same(text, `${text}\nx`), false);
  assert.ok(Date.now() - startedAt < 5000, `${Date.now() - startedAt} ms`);
});

const diffOf = (path, removed, added) => `diff --git a/${path} b/${path}\nindex 1111111..2222222 100644\n--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-${removed}\n+${added}\n`;
const LAID = diffOf(PATH, 'x=1', 'x = 1');

test('the check of a fix lets the layout of a test through, and nothing else in tests', () => {
  const check = (text, paths) => checkFix(parseDiff(text), paths);
  assert.deepEqual(check(LAID), { laid: [PATH], reasons: [] });
  assert.deepEqual(check(LAID, [PATH]), { laid: [PATH], reasons: [] });
  assert.deepEqual(check(LAID, []), { laid: [], reasons: [`${PATH}: protected path`] });
  assert.deepEqual(check(diffOf(PATH, 'x = 1', 'x = 2'), [PATH]), { laid: [], reasons: [`${PATH}: protected path`] });
  assert.deepEqual(check(LAID + diffOf('src/a.py', 'a', 'b  # noqa')), { laid: [PATH], reasons: ['src/a.py: silences a checker with "# noqa". Leave that out, also when the lines around it have it.'] });
  assert.deepEqual(check(diffOf('src/a.py', 'x=1', 'x = 1')), { laid: [], reasons: [] });
  assert.deepEqual(check(''), { laid: [], reasons: ['empty diff'] });
});

const NEW = 'tests/test_redeye_7.py';
const added = (path, lines = 1) => fileOf([], Array(lines).fill('x'), { path, oldPath: null });

test('one new test file is let through at its own path only, with a limit of its own', () => {
  const source = (lines) => fileOf([], Array(lines).fill('x'), { path: 'src/a.py', oldPath: 'src/a.py' });
  const changed = fileOf(['x'], ['y'], { path: NEW, oldPath: NEW });
  const [closed, tooLong] = [[`${NEW}: protected path`], [`${NEW}: 121 changed lines, limit is 120`]];
  for (const [files, own, whole] of [
    [[added(NEW)], [], []],
    [[source(120), added(NEW, 120)], [], []],
    [[source(1), added(NEW, 121)], tooLong, tooLong],
    [[source(121), added(NEW)], ['src/a.py: 121 changed lines, limit is 120'], ['src/a.py: 121 changed lines, limit is 120']],
    [[changed], [], closed],
    [[added(NEW), added('tests/test_b.py')], ['tests/test_b.py: protected path'], ['tests/test_b.py: protected path']],
    [[fileOf(['x'], ['x'], { path: NEW, oldPath: 'tests/test_b.py' })], [closed[0].replace(NEW, 'tests/test_b.py'), closed[0]], [closed[0].replace(NEW, 'tests/test_b.py'), closed[0]]],
    [[added(NEW, 1)].map((file) => ({ ...file, mode: '120000' })), [`${NEW}: symlink`], [`${NEW}: symlink`]],
    [[], ['empty diff'], ['empty diff']],
  ]) {
    assert.deepEqual(checkEdits(files, NEW), own);
    assert.deepEqual(checkFix(files, [], NEW).reasons, whole);
  }
  assert.deepEqual(checkEdits([added(NEW)]), closed);
  assert.deepEqual(checkFix([added(NEW)]).reasons, closed);
  assert.deepEqual(checkFix([...parseDiff(LAID), added(NEW)], [PATH], NEW), { laid: [PATH], reasons: [] });
});

test('a protected file or a link in a folder of tests is no layout', () => {
  for (const text of [diffOf('tests/tox.ini', 'x=1', 'x = 1'), LAID.replace('100644', '120000')]) {
    const { laid, reasons } = checkFix(parseDiff(text));
    assert.deepEqual([laid, reasons.length > 0], [[], true]);
  }
});
