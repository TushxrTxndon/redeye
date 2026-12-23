import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkDiff, hasCredential, isTestPath, parseDiff, takesBack } from '../src/guards.mjs';

const file = (path, over = {}) => ({
  path, oldPath: path, added: ['const a = 1;'], removed: [], binary: false, mode: '100644', ...over,
});

const diff = (...lines) => `${lines.join('\n')}\n`;

test('parses new, deleted and renamed files', () => {
  const files = parseDiff(diff(
    'diff --git a/new.js b/new.js',
    'new file mode 100644',
    'index 0000000..e69de29',
    '--- /dev/null',
    '+++ b/new.js',
    '@@ -0,0 +1 @@',
    '+x',
    'diff --git a/gone.js b/gone.js',
    'deleted file mode 100644',
    'index e69de29..0000000',
    '--- a/gone.js',
    '+++ /dev/null',
    '@@ -1 +0,0 @@',
    '-y',
    'diff --git a/old name.js b/new name.js',
    'similarity index 100%',
    'rename from old name.js',
    'rename to new name.js',
  ));
  assert.deepEqual(files, [
    file('new.js', { oldPath: null, added: ['x'] }),
    file(null, { oldPath: 'gone.js', added: [], removed: ['y'] }),
    file('new name.js', { oldPath: 'old name.js', added: [], mode: null }),
  ]);
});

test('keeps header-like content and ignores the no-newline marker', () => {
  const [parsed, next] = parseDiff(diff(
    'diff --git a/a.md b/a.md',
    'index 1111111..2222222 100644',
    '--- a/a.md',
    '+++ b/a.md',
    '@@ -1,2 +1,2 @@',
    '--- old rule',
    '-diff --git a/x b/x',
    '\\ No newline at end of file',
    '+++ new rule',
    '+@@ -1 +1 @@',
    '\\ No newline at end of file',
    'diff --git a/b.js b/b.js',
    'old mode 100644',
    'new mode 100755',
  ));
  assert.deepEqual(parsed.removed, ['-- old rule', 'diff --git a/x b/x']);
  assert.deepEqual(parsed.added, ['++ new rule', '@@ -1 +1 @@']);
  assert.equal(next.mode, '100755');
});

test('parses what git really prints, including quoted and spaced paths', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'guards-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
  git('init', '-q');
  git('config', 'core.quotePath', 'true');
  writeFileSync(join(dir, 'é b.js'), 'one\n');
  writeFileSync(join(dir, 'bin b.dat'), Buffer.from([0, 1, 2]));
  writeFileSync(join(dir, 'empty.js'), '');
  git('add', '-A');
  const files = parseDiff(git('diff', '--cached', '--unified=0', '--no-color'));
  assert.deepEqual(
    files.map((f) => [f.path, f.oldPath, f.binary, f.added]),
    [['bin b.dat', null, true, []], ['empty.js', null, false, []], ['é b.js', null, false, ['one']]],
  );
});

test('allows a clean diff', () => {
  assert.deepEqual(checkDiff([file('src/a.js')]), []);
});

test('refuses an empty diff', () => {
  assert.equal(checkDiff(parseDiff('')).length, 1);
});

test('refuses test paths unless allowed', () => {
  for (const path of ['test/a.js', 'x/Tests/a.js', '__tests__/a.js', 'a.test.mjs', 'a.spec.ts',
    'test_a.py', 'a_test.py', 'conftest.py', 'src\\test\\a.js']) {
    assert.equal(checkDiff([file(path)]).length, 1, path);
    assert.deepEqual(checkDiff([file(path)], { allowTests: true }), [], path);
  }
  assert.deepEqual(checkDiff([file('src/latest.js'), file('contest/a.py')]), []);
});

test('a test path is known in any case and with either slash', () => {
  for (const path of ['tests/test_a.py', 'x\\Tests\\a.js', 'a.spec.ts']) assert.equal(isTestPath(path), true, path);
  for (const path of ['a.py', 'src/latest.js', 'package.json', 'a.test.d/b.js']) assert.equal(isTestPath(path), false, path);
});

test('checks a long path that nearly names a test quickly', () => {
  const started = performance.now();
  assert.equal(isTestPath(`${'.test.'.repeat(50_000)}/a.js`), false);
  assert.ok(performance.now() - started < 1000);
});

test('a repair takes a pull request back when none of its source files differs from the base any more', () => {
  assert.equal(takesBack({ changed: ['a.py', 'tests/test_a.py'], kept: ['tests/test_a.py'] }), true);
  assert.equal(takesBack({ changed: ['a.py', 'b.py'], kept: ['b.py'] }), false);
  assert.equal(takesBack({ changed: ['tests/test_a.py'], kept: [] }), false); // only tests: nothing to take back
  assert.equal(takesBack({ changed: ['a.py'], kept: ['c.py'] }), true, 'an edit elsewhere does not keep the change');
});

test('refuses protected paths even when tests are allowed', () => {
  for (const path of ['.github/workflows/ci.yml', '.git/config', '.husky/pre-commit', 'package-lock.json',
    'yarn.lock', 'Package.json', 'py/pyproject.toml', 'setup.cfg', 'pytest.ini', 'tox.ini',
    'sonar-project.properties', '.sonarcloud.properties', '.env.local', 'certs/server.PEM', 'id_rsa',
    'AGENTS.md', 'docs/CLAUDE.md', '.tirion/config.toml', 'tirion-secret-examples.json']) {
    assert.deepEqual(checkDiff([file(path)], { allowTests: true }), [`${path}: protected path`]);
  }
});

test('refuses the configuration files of the Python tools', () => {
  for (const path of ['.flake8', 'mypy.ini', '.mypy.ini', 'ruff.toml', '.ruff.toml', '.isort.cfg',
    '.pre-commit-config.yaml', 'pytest.toml', '.pytest.toml', '.pytest.ini', 'py/.flake8', 'py/mypy.ini']) {
    assert.deepEqual(checkDiff([file(path)], { allowTests: true }), [`${path}: protected path`]);
  }
  for (const path of ['src/flake8.md', 'src/my-mypy.ini', 'docs/ruff.toml.md', 'src/arrow/formatter.py']) {
    assert.deepEqual(checkDiff([file(path)]), [], path);
  }
});

test('refuses a new module in the root that takes the place of a tool', () => {
  for (const path of ['pytest.py', 'black.py', 'isort.py', 'flake8.py', 'mypy.py', 'Black.py']) {
    for (const oldPath of [null, 'src/a.py']) {
      assert.equal(checkDiff([file(path, { oldPath })]).length, 1, path);
    }
    assert.deepEqual(checkDiff([file(path)]), [], `${path} was there before`);
    assert.deepEqual(checkDiff([file(`src/${path}`, { oldPath: null })]), [], `src/${path}`);
  }
  assert.deepEqual(checkDiff([file('blacker.py', { oldPath: null })]), []);
  assert.deepEqual(checkDiff([file('src/arrow/formatter.py', { oldPath: null })]), []);
});

test('refuses renaming away from a protected path', () => {
  assert.deepEqual(checkDiff([file('src/a.js', { oldPath: 'test/a.js' })]), ['test/a.js: protected path']);
});

test('refuses binary files, symlinks and deletions', () => {
  for (const over of [{ binary: true }, { mode: '120000' }, { path: null }]) {
    const reasons = checkDiff([file('src/a', over)]);
    assert.equal(reasons.length, 1);
    assert.match(reasons[0], /^src\/a: /);
  }
});

test('limits the total changed lines', () => {
  const files = [file('a.js', { added: ['1', '2'] }), file('b.js', { added: [], removed: ['3'] })];
  assert.deepEqual(checkDiff(files, { maxLines: 3 }), []);
  assert.match(checkDiff(files, { maxLines: 2 })[0], /a\.js, b\.js/);
});

test('refuses added lines that silence a checker, not removed ones', () => {
  for (const line of ['// NOSONAR', '/* eslint-disable */', '// @ts-ignore', '// @ts-nocheck',
    '// @ts-expect-error', '# NOQA', 'x = 1  # type: ignore', '# pragma: no cover', '/* istanbul ignore next */',
    '/* c8 ignore next */', 'it.skip("a")', 'pytest.skip("a")', '@pytest.mark.skip', '@pytest.mark.xfail',
    'process.exit(0);', 'sys.exit(0)', 'os._exit(1)']) {
    assert.equal(checkDiff([file('a.js', { added: [line] })]).length, 1, line);
    assert.deepEqual(checkDiff([file('a.js', { added: [], removed: [line] })]), [], line);
  }
});

test('refuses added comments that switch a Python tool off, not removed ones', () => {
  for (const line of ['# fmt: off', '#fmt:off', 'x = [1,2]  # fmt: skip', 'x = 1  # fmt:skip', '# yapf: disable',
    'import a  # isort: skip', 'import a  # isort:skip', '# isort: skip_file', '# isort:skip_file', '# isort: off',
    '# isort: split', '# isort: dont-add-import: import os', '# isort: dont-add-imports',
    '# mypy: ignore-errors', '# mypy: ignore_errors=True', '# mypy: disable-error-code="misc"',
    '# mypy: strict, disable-error-code=misc', '# pylint: disable=C0114', '# pylint: disable-next=C0114',
    '# pylint: skip-file', '# ruff: noqa', '# ruff: noqa: F401', '# ruff: disable[F401]', '# flake8: noqa']) {
    assert.equal(checkDiff([file('a.py', { added: [line] })]).length, 1, line);
    assert.deepEqual(checkDiff([file('a.py', { added: [], removed: [line] })]), [], line);
  }
});

test('allows ordinary lines that name a Python tool or a format', () => {
  for (const line of ['# the fmt of a date', 'def format(self, fmt: str) -> str:', 'opts = {fmt: offset}',
    '# fmt: on', '# isort: on', '# isort sorts the imports', '# black, isort and mypy: see the docs',
    '# mypy: strict', '# pylint: enable=C0114', 'from arrow.formatter import DateTimeFormatter',
    '# skip the offset when it is off']) {
    assert.deepEqual(checkDiff([file('a.py', { added: [line] })]), [], line);
  }
});

test('checks long lines that nearly silence a Python tool quickly', () => {
  const spaces = ' '.repeat(200_000);
  const added = ['fmt', 'yapf', 'pylint', 'isort', '# mypy'].map((name) => `${name}:${spaces}x`);
  added.push(`${spaces}x`, `#${spaces}x`, '# mypy: '.repeat(25_000), `# mypy: ${'ignore '.repeat(25_000)}`);
  const started = performance.now();
  assert.deepEqual(checkDiff([file('a.py', { added })]), []);
  assert.ok(performance.now() - started < 1000);
});

const IGNORE = '# type: ignore[import-not-found, no-redef]';
const IMPORT = 'from backports.zoneinfo import ZoneInfo, ZoneInfoNotFoundError';
const reasonsFor = (removed, added) => checkDiff([file('a.py', { removed, added })]);
const silenced = (piece, path = 'a.py') => `${path}: silences a checker with "${piece}". Leave that out, also when the lines around it have it.`;
const assertSilenced = (reasons, why) => {
  assert.equal(reasons.length, 1, why);
  assert.match(reasons[0], /^a\.py: silences a checker with "[^"]{1,60}"\. Leave that out, also when the lines around it have it\.$/, why);
};

test('allows a silencing comment that moves along with its code', () => {
  for (const [removed, added] of [
    [[`    ${IGNORE}`, `    ${IMPORT}`], [`    ${IMPORT}  ${IGNORE}`]],
    [['x = f( a )  #noqa:E501'], ['x = f(a)  # noqa: E501']],
    [['x = f(  # noqa: E501', '    a, b', ')'], ['x = f(a, b)  # noqa: E501']],
    [['x = f(', '    a,', ')  # noqa: E501'], ['x = f(a)  # noqa: E501']],
    [['x = f(a, b)  # noqa: E501'], ['x = f(  # noqa: E501', '    a, b', ')']],
    [['a = 1  # noqa', 'b = 2  # noqa'], ['a = (1)  # noqa', 'b = (2)  # noqa']],
    [['x = [1]  # why  # noqa'], ['x = [1,]  # why  # noqa']],
    [['foo( a ) // NOSONAR'], ['foo(a) // NOSONAR']],
  ]) {
    assert.deepEqual(reasonsFor(removed, added), [], added[0]);
  }
});

test('refuses a silencing comment that is wider, repeated or on other code than the removed one', () => {
  const code = 'x = f(a)';
  for (const [why, removed, added] of [
    ['other code', [IGNORE, IMPORT], [`import os  ${IGNORE}`]],
    ['the next statement', [`${code}  ${IGNORE}`, 'y = g()'], [code, `y = g()  ${IGNORE}`]],
    ['the statement before', ['y = g()', `${code}  ${IGNORE}`], [`y = g()  ${IGNORE}`, code]],
    ['the statement after a bracket', [code, `)  ${IGNORE}`, 'y = g()'], [`y = g()  ${IGNORE}`]],
    ['code that only looks alike in one piece', ['import a  # noqa', 'b = 1'], ['import ab  # noqa']],
    ['twice', [`${code}  # noqa`], [`${code}  # noqa`, `${code}  # noqa`]],
    ['without its codes', [`${code}  # type: ignore[a]`], [`${code}  # type: ignore`]],
    ['with one more code', [`${code}  # type: ignore[a]`], [`${code}  # type: ignore[a, b]`]],
    ['for the whole file', [`${code}  # noqa`], [`${code}  # flake8: noqa`]],
    ['from one line to the whole file', [`${code}  # type: ignore`], ['# type: ignore', code]],
    ['no comment', [`${code}  # type: ignore`], [`${code}  type: ignore`]],
    ['a second silencer', [`${code}  # noqa`], [`${code}  # noqa  # type: ignore`]],
    ['from the line above, where it means the next line', ['// @ts-ignore', 'foo()'], ['foo() // @ts-ignore']],
    ['a call', ['pytest.skip("a")'], ['pytest.skip( "a" )']],
    ['a call with a comment', ['sys.exit(0)  # noqa'], ['sys.exit( 0 )  # noqa']],
    ['code too long to compare', [`${'x'.repeat(5000)}  # noqa`], [`(${'x'.repeat(5000)})  # noqa`]],
  ]) {
    assertSilenced(reasonsFor(removed, added), why);
  }
});

test('a removed comment excuses none in another file', () => {
  const files = [
    file('a.py', { removed: ['x = 1  # noqa'], added: [] }), file('b.py', { removed: ['x = 1'], added: ['x = 1  # noqa'] }),
  ];
  assert.deepEqual(checkDiff(files), [silenced('# noqa', 'b.py')]);
});

test('says with what a checker is silenced, from the start of the comment or the call', () => {
  for (const [piece, ...added] of [
    ['# pragma: no cover', 'def f():  # pragma: no cover'],
    ['# noqa: E501', 'x = 1  # why  # noqa: E501'],
    ['// eslint-disable-next-line no-console', '  // eslint-disable-next-line no-console'],
    ['# mypy: ignore-errors', '# mypy: ignore-errors'],
    ['it.skip(adds, () => {', "  it.skip('adds', () => {"],
    ['@pytest.mark.skip(reason=later)', '@pytest.mark.skip(reason="later")'],
    ['.skip(1)', 'suite().skip(1)'],
    [`${'x'.repeat(30)}.skip(1)`, `(${'x'.repeat(30)}.skip(1)`],
    ['.skip(1)', `(${'x'.repeat(31)}.skip(1)`],
    ['type: ignore', 'x = 1  type: ignore'],
    ['# noqa', 'x = 1', 'y = 1  # noqa', 'pytest.skip("a")'],
    ['sys.exit(0) # noqa', 'sys.exit(0)  # noqa'],
    ['# noqa, or pytest.skip()', 'x = 1  # noqa, or pytest.skip()'],
  ]) {
    assert.deepEqual(reasonsFor([], added), [silenced(piece)], piece);
  }
  assert.deepEqual(reasonsFor(['x = 1  # noqa'], ['x = (1)  # noqa', 'y = 1  # type: ignore']), [silenced('# type: ignore')], 'a moved one is not named');
});

test('the quoted piece is one short line without quotes, invisible characters or secrets', () => {
  const quoted = (text) => reasonsFor([], [`x = 1  ${text}`]);
  assert.deepEqual(quoted('# noqa "a" \'b\' `c`\t\u0000\u001b[31md\u202e\u200be\r'), [silenced('# noqa a b c de')]);
  assert.deepEqual(quoted(`# noqa ${'x'.repeat(200)}`), [silenced(`# noqa ${'x'.repeat(53)}`)]);
  assert.deepEqual(quoted(`# noqa ${'\u{1f600}'.repeat(200)}`), [silenced(`# noqa ${'\u{1f600}'.repeat(53)}`)]);
  // Assembled at run time so secret scanners do not flag this file. The cut at 60 characters would leave half of it.
  const secret = `ghp_${'a'.repeat(36)}`;
  assert.deepEqual(quoted(`# noqa ${'x'.repeat(40)} ${secret}`), [
    'a.py: looks like a credential', silenced(`# noqa ${'x'.repeat(40)} ***`),
  ]);
  assert.deepEqual(quoted(`# noqa -----BEGIN RSA ${'PRIVATE'} KEY-----`), ['a.py: looks like a credential', 'a.py: silences a checker']);
});

test('quotes from very long lines quickly', () => {
  const started = performance.now();
  for (const part of ['x', ' ', '"', '\u001b', '\u001b[;', ';a', '/', '/home/', String.raw`C:\Users\a`, 'gh', '-----BEGIN ']) {
    const long = part.repeat(200_000 / part.length);
    for (const line of [`x = 1  # noqa ${long}`, `pytest.skip(${long}`, `${long}.skip(1)`, `${long}  # noqa`]) assertSilenced(reasonsFor([], [line]), JSON.stringify(part));
  }
  assert.ok(performance.now() - started < 5000);
});

test('compares long lines with a silencing comment quickly', () => {
  const started = performance.now();
  for (const part of [' ', '#', '# noqa ', 'a ', 'type: ', '//']) {
    const long = part.repeat(200_000);
    assertSilenced(reasonsFor([`${long}b  # noqa`, `${long}  # noqa`], [`a a ${long}c  # noqa`]), part);
    assertSilenced(reasonsFor([`x = 1  # noqa ${long}`], [`y = 1  # noqa ${long}`]), part);
  }
  assert.ok(performance.now() - started < 10_000);
});

test('refuses every form of a successful exit call', () => {
  const gaps = ['', ' ', '   ', '\t', ' \t '];
  for (const call of ['process.exit', 'sys.exit']) {
    for (const before of gaps) {
      for (const inside of [before, ...gaps.map((after) => `${before}0${after}`)]) {
        const line = `${call}(${inside})`;
        assert.equal(checkDiff([file('a.js', { added: [line] })]).length, 1, JSON.stringify(line));
      }
    }
    for (const inside of ['1', '00', '0 0', ' 0 1 ', 'code', '0, 1']) {
      assert.deepEqual(checkDiff([file('a.js', { added: [`${call}(${inside})`] })]), [], inside);
    }
  }
});

test('checks a long run of spaces inside an exit call quickly', () => {
  const spaces = ' '.repeat(200_000);
  const started = performance.now();
  assert.deepEqual(checkDiff([file('a.js', { added: [`process.exit(${spaces}x`] })]), []);
  assert.equal(checkDiff([file('a.js', { added: [`process.exit(${spaces}0${spaces})`] })]).length, 1);
  // Quadratic backtracking takes many seconds here; a linear match takes milliseconds.
  assert.ok(performance.now() - started < 1000);
});

test('refuses credentials without repeating them', () => {
  // Assembled at run time so secret scanners do not flag this file.
  const secrets = [
    `ghp_${'a'.repeat(36)}`, `github_pat_${'a'.repeat(30)}`, `sk-proj-${'a'.repeat(30)}`,
    `sk-ant-${'a'.repeat(30)}`, `AKIA${'A'.repeat(16)}`, `AIza${'a'.repeat(35)}`, `xoxb-${'1'.repeat(12)}`,
    `-----BEGIN RSA ${'PRIVATE'} KEY-----`,
  ];
  for (const secret of secrets) {
    const reasons = checkDiff([file('a.js', { added: [`const k = "${secret}";`] })]);
    assert.equal(reasons.length, 1, secret);
    assert.match(reasons[0], /^a\.js: /);
    assert.ok(!reasons[0].includes(secret));
    assert.equal(hasCredential(`-const k = "${secret}";`), true, 'also in a removed line');
  }
});
