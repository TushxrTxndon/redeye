import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createScrub } from '../src/scrub.mjs';

const ROOTS = ['/app', '/home/runner/work/redeye/redeye', String.raw`C:\Users\bob\redeye`, String.raw`D:\nightShift\redeye`];
const HOME = '/srv/amy';

const scrubOf = (root) => createScrub({ root, home: HOME });

/** The ways one folder can be written. */
function formsOf(folder) {
  const slashed = folder.replaceAll('\\', '/');
  const back = slashed.replaceAll('/', '\\');
  const forms = [slashed, back, back.replaceAll('\\', '\\\\'), slashed.replaceAll('/', String.raw`\/`)];
  return [...forms, ...forms.map((form) => form.toUpperCase())];
}

for (const root of ROOTS) {
  test(`${root} is hidden in every form and place`, () => {
    const scrub = scrubOf(root);
    const places = [
      ['', ''], ['', '/src/a.mjs'], ['at ', String.raw`\src`], ['"', '"'], ["'", "'"], ['`', '`'], ['(', ')'], ['[', ']'], ['{', '}'],
      ['<', '>'], ['cwd=', ' x'], ['cwd:', ','], ['/usr/bin:', ':/bin'], ['in ', '.'], ['in ', '...'], ['in ', '. Then'], ['', '?'],
      ['', '->/data'], ['a\n', '\nb'], [String.raw`a\n`, String.raw`\nb`], ['\u001b[32m', '\u001b[0m'],
      [String.raw`\u001b[1;32m`, String.raw`\u001b[0m`], ['cc -I', '/include'], ['\n-', '/a'], ['\n+', '/a'], ['_', '_'], ['**', '**'],
    ];
    for (const form of formsOf(root)) {
      for (const [before, after] of places) assert.equal(scrub(before + form + after), `${before}.${after}`);
    }
  });

  test(`${root} is hidden in file URLs`, () => {
    const path = root.replaceAll('\\', '/').replace(/^\//, '');
    for (const start of ['file:///', 'file://localhost/', String.raw`file:\/\/\/`, 'FILE:///']) {
      const cleaned = scrubOf(root)(`at ${start}${path}/src/a.mjs:3:1`);
      assert.match(cleaned, /^at file:[^:]*\.\/src\/a\.mjs:3:1$/i);
      assert.ok(!cleaned.includes(path), cleaned);
    }
  });

  test(`${root} is left alone inside a longer name`, () => {
    // Away from the home folders, which are hidden by a rule of their own.
    const folder = root.replace(/home|Users/, 'srv');
    const scrub = scrubOf(folder);
    for (const after of ['2', '-old', '.old', '_2', '@2', '-2/src', 'le']) {
      assert.equal(scrub(`in ${folder}${after}`), `in ${folder}${after}`);
    }
    assert.equal(scrub(`x${folder}`), `x${folder}`);
  });
}

test('repositories, web addresses and other paths survive the root /app', () => {
  const kept = [
    'acme/app', 'Repository: acme/app', 'acme-/app', 'a/app#7', '[m/app](x)', 'https://github.com/acme/app/pull/7', 'git@github.com:acme/app.git',
    'http://app/health', 'https://app', '/srv/app', '/srv/app2', '/srv//app', String.raw`C:\srv\app`, String.raw`acme\/app`,
    './app', '../app/x', '~/app', 'diff --git a/app/x b/app/x', 'src/app/index.mjs', '/apple',
  ];
  const scrub = scrubOf('/app');
  for (const text of kept) assert.equal(scrub(text), text);
});

test('repositories named like the working folder survive', () => {
  for (const root of ROOTS) assert.equal(scrubOf(root)('redeye/redeye and bob/redeye'), 'redeye/redeye and bob/redeye');
});

test('the home folder is hidden as a whole path too', () => {
  const scrub = scrubOf('/app');
  assert.equal(scrub('/srv/amy/.npmrc and "/srv/amy"'), '~/.npmrc and "~"');
  assert.equal(scrub('/srv/amyl and x/srv/amy'), '/srv/amyl and x/srv/amy');
  assert.equal(scrub(String.raw`C:\Users\eve\x and /home/eve/x`), String.raw`~\x and ~/x`);
});

test('long hostile text is cleaned in linear time', () => {
  const scrub = scrubOf('/app');
  const started = performance.now();
  for (const part of ['/', '\\', '-', '/app-', '/app.', '\u001b[1;', 'file:///', '/app']) scrub(part.repeat(100_000));
  scrub(`/app${'-'.repeat(500_000)}`);
  assert.ok(performance.now() - started < 5000);
});
