import { flatten } from '../nightdesk/text.mjs';
import { createScrub } from './scrub.mjs';

const ESCAPES = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13 };
const HUNK = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/;
const MODE = /^(?:new file mode|deleted file mode|new mode|index [0-9a-f]+\.\.[0-9a-f]+) (\d{6})$/;

function escapedByte(token) {
  if (token.length === 4) return Number.parseInt(token.slice(1), 8);
  return ESCAPES[token[1]] ?? token.codePointAt(1);
}

// Git C-quotes unusual paths, writing non-ASCII bytes as octal escapes.
function unquote(name) {
  if (!name.startsWith('"')) return name;
  const tokens = name.slice(1, -1).match(/\\[0-7]{3}|\\.|[^\\]+/g) ?? [];
  const bytes = tokens.map((t) => (t.startsWith('\\') ? Buffer.from([escapedByte(t)]) : Buffer.from(t)));
  return Buffer.concat(bytes).toString('utf8');
}

function closingQuote(text) {
  let i = 1;
  while (i < text.length && text[i] !== '"') i += text[i] === '\\' ? 2 : 1;
  return i;
}

function splitHeader(rest) {
  if (rest.startsWith('"')) {
    const end = closingQuote(rest) + 1;
    return [rest.slice(0, end), rest.slice(end + 1)];
  }
  let space = rest.indexOf(' "');
  if (space < 0) {
    // Unrenamed paths repeat, which settles where a name with spaces ends.
    const half = (rest.length - 1) / 2;
    space = rest.slice(2, half) === rest.slice(half + 3) ? half : rest.indexOf(' b/');
  }
  return [rest.slice(0, space), rest.slice(space + 1)];
}

function newFile(header) {
  const [oldPath, path] = splitHeader(header.slice('diff --git '.length)).map((n) => unquote(n).slice(2));
  return { path, oldPath, added: [], removed: [], binary: false, mode: null };
}

function readMeta(file, line) {
  const mode = MODE.exec(line);
  if (mode) file.mode = mode[1];
  if (line.startsWith('new file mode ')) file.oldPath = null;
  if (line.startsWith('deleted file mode ')) file.path = null;
  const moved = /^(?:rename|copy) (from|to) (.+)$/.exec(line);
  if (moved) file[moved[1] === 'from' ? 'oldPath' : 'path'] = unquote(moved[2]);
  if (line.startsWith('Binary files ') || line === 'GIT binary patch') file.binary = true;
}

function readHunkLine(file, left, line) {
  if (line.startsWith('\\')) return;
  if (line.startsWith('+')) {
    file.added.push(line.slice(1));
    left.new -= 1;
  } else if (line.startsWith('-')) {
    file.removed.push(line.slice(1));
    left.old -= 1;
  } else {
    left.old -= 1;
    left.new -= 1;
  }
}

/**
 * Parses `git diff --unified=0 --no-color` output.
 * `oldPath` is null for a new file and `path` is null for a deleted one.
 */
export function parseDiff(text) {
  const files = [];
  let file;
  // Lines still owed by the current hunk, so content is never mistaken for a header.
  let left = { old: 0, new: 0 };
  for (const line of text.split('\n')) {
    if (left.old > 0 || left.new > 0) {
      readHunkLine(file, left, line);
    } else if (line.startsWith('diff --git ')) {
      file = newFile(line);
      files.push(file);
    } else if (file) {
      const hunk = HUNK.exec(line);
      if (hunk) left = { old: Number(hunk[1] ?? 1), new: Number(hunk[2] ?? 1) };
      else readMeta(file, line);
    }
  }
  return files;
}

const TEST_PATHS = [
  /(?:^|\/)(?:test|tests|__tests__)\//,
  /(?:^|\/)test_[^/]*\.py$/,
  /_test\.py$/,
  /(?:^|\/)conftest\.py$/,
];

// Only for the last part of a path: a pattern that looks for that part itself backtracks quadratically.
const TEST_NAME = /\.(?:test|spec)\./;

const PROTECTED_PATHS = [
  /(?:^|\/)\.(?:github|git|husky)(?:\/|$)/,
  /(?:^|\/)(?:package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|bun\.lockb|go\.sum)$/,
  /\.lock$/,
  /(?:^|\/)(?:package\.json|pyproject\.toml|setup\.cfg|tox\.ini)$/,
  /(?:^|\/)\.?(?:mypy\.ini|ruff\.toml|pytest\.(?:ini|toml))$/,
  /(?:^|\/)\.(?:flake8|isort\.cfg|pre-commit-config\.yaml)$/,
  /(?:^|\/)(?:sonar-project\.properties|\.sonarcloud\.properties)$/,
  /(?:^|\/)\.env[^/]*(?:\/|$)/,
  /\.(?:pem|key|p12|pfx|ppk|jks|keystore)$/,
  /(?:^|\/)id_(?:rsa|dsa|ecdsa|ed25519)$/,
  // What steers an agent, or tells Tirion's scan which secrets to pass over.
  /(?:^|\/)(?:\.(?:tirion|claude|cursor)(?:\/|$)|(?:agents|claude|tirion)\.md$|tirion-secret-examples\.json$)/i,
];

// Python finds a module in the root of the repository before the installed tool of that name.
const TOOL_MODULE = /^(?:pytest|black|isort|flake8|mypy)\.py$/;

const SILENCING_COMMENTS = [
  /nosonar/i,
  /eslint-disable/i,
  /@ts-(?:ignore|nocheck|expect-error)/i,
  /\bnoqa\b/i,
  /type:\s*ignore/i,
  /pragma:\s*no cover/i,
  /\bfmt:\s*(?:off|skip)\b/i,
  /\b(?:yapf|pylint|ruff):\s*disable\b/i,
  /\bpylint:\s*skip-file\b/i,
  // No \b after skip: isort looks for the bare text, which also covers skip_file.
  /\bisort:\s*(?:skip|off\b|split\b|dont-add-import)/i,
  // mypy reads options only from a comment that starts the line, several of them separated by commas.
  /^\s*#\s*mypy:.*\b(?:ignore|disable)[-_]/i,
  /(?:istanbul|c8) ignore/i,
];

const SILENCING_CALLS = [
  /\.skip\(/,
  /pytest\.skip|pytest\.mark\.(?:skip|xfail)/,
  // One \s* per stretch of spaces: two around an optional 0 backtrack quadratically.
  /(?:process|sys)\.exit\(\s*(?:0\s*)?\)/,
  /os\._exit\(/,
];

const CREDENTIALS = [
  /gh[pousr]_[A-Za-z0-9]{36}/,
  /github_pat_\w{22}/,
  /\bsk-[\w-]{20}/, // OpenAI and Anthropic
  /(?:AKIA|ASIA)[0-9A-Z]{16}/,
  /AIza[\w-]{35}/,
  /xox[abprs]-[A-Za-z0-9-]{10}/,
  /-----BEGIN [A-Z ]{0,30}PRIVATE KEY/,
];

const matches = (patterns, text) => patterns.some((pattern) => pattern.test(text));

const normalize = (path) => path.replaceAll('\\', '/').toLowerCase();

export const hasCredential = (text) => matches(CREDENTIALS, text);

export function isTestPath(path) {
  const normal = normalize(path);
  return matches(TEST_PATHS, normal) || TEST_NAME.test(normal.slice(normal.lastIndexOf('/') + 1));
}

/**
 * Whether a repair undid the pull request. `changed` is what the PR changed against its merge base, `kept` is what still
 * differs from that base after the repair. Tests do not count: a repair may not touch them, so they always stay.
 */
export function takesBack({ changed, kept }) {
  const sources = changed.filter((path) => !isTestPath(path));
  return sources.length > 0 && !sources.some((path) => kept.includes(path));
}

function isProtected(path, allowTests) {
  return matches(PROTECTED_PATHS, normalize(path)) || (!allowTests && isTestPath(path));
}

// Only a new file: a project may already have a module of that name and need it repaired.
function replacesTool({ path, oldPath }) {
  return path !== null && path !== oldPath && TOOL_MODULE.test(normalize(path));
}

const WORDS = /\w+|[^\w\s]/g;
// A formatter adds and drops commas and brackets when it splits and joins lines.
const CODE_WORDS = /\w+|[^\w\s,()[\]{}]/g;
// Longer code is refused, not compared: the search would take too long.
const CODE_LIMIT = 1000;

/** The text with one space after each word or sign, so that white space makes no difference but still ends a word. */
const spaced = (text, words) => (text.match(words) ?? []).map((word) => `${word} `).join('');

/** Where the first match of any pattern begins, or Infinity. */
const firstOf = (patterns, text) => Math.min(...patterns.map((pattern) => text.search(pattern)).filter((index) => index >= 0));

/** Where the comment begins that holds what stands at `index`, or -1. */
function commentStart(line, index) {
  const before = line.slice(0, index);
  return Math.max(...['#', '//', '/*'].map((mark) => before.lastIndexOf(mark)));
}

/** Splits a line at the start of the comment that silences a checker; null when there is no such comment. */
function splitSilencer(line) {
  const found = firstOf(SILENCING_COMMENTS, line);
  if (found === Infinity) return null;
  const start = commentStart(line, found);
  if (start < 0) return null;
  return {
    comment: spaced(line.slice(start), WORDS), code: spaced(line.slice(0, start), CODE_WORDS), alone: !line.slice(0, start).trim(),
  };
}

/** The removed code in one piece, and for each silencing comment in it the stretch of code that it stood on. */
function readRemoved(lines) {
  const silencers = [];
  let code = ' ';
  for (const line of lines) {
    const silencer = splitSilencer(line);
    const start = code.length;
    if (silencer) code += silencer.code;
    else if (!/^\s*(?:#|\/\/)/.test(line)) code += spaced(line, CODE_WORDS);
    if (silencer) {
      // After a mere bracket it belongs to the code before, alone on its line to the code that follows.
      const afterBracket = !silencer.alone && silencer.code === '';
      silencers.push({ ...silencer, start: afterBracket ? start - 1 : start, end: code.length });
    }
  }
  return { code, silencers };
}

/** Whether an added comment is the removed one, still on the code that one stood on. */
function isMoved(added, removed, removedCode) {
  if (added.comment !== removed.comment || added.code === '' || added.code.length > CODE_LIMIT) return false;
  // Alone on its line, a comment of JavaScript means the next line; behind code it would mean another one.
  if (removed.alone && !removed.comment.startsWith('#')) return false;
  const wanted = ` ${added.code}`;
  // Only as much as a match can cover that has a word in common with the removed comment's stretch.
  const from = Math.max(0, removed.start - wanted.length + 1);
  const to = Math.max(removed.end, removed.start + 1) + wanted.length - 2;
  return removedCode.slice(from, to).includes(wanted);
}

/**
 * The first added line that silences a checker, or undefined. A comment that was there before is no new silencer.
 * Each removed one excuses one added one, and in doubt none.
 */
function silencingLine({ added, removed }) {
  const silencing = added.filter((line) => matches(SILENCING_CALLS, line) || matches(SILENCING_COMMENTS, line));
  if (silencing.length === 0) return undefined;
  const { code, silencers } = readRemoved(removed);
  return silencing.find((line) => {
    if (matches(SILENCING_CALLS, line)) return true;
    const silencer = splitSilencer(line);
    const index = silencer ? silencers.findIndex((old) => isMoved(silencer, old, code)) : -1;
    if (index >= 0) silencers.splice(index, 1);
    return index < 0;
  });
}

const MAX_PIECE = 60;
const MAX_NAME = 30;
const NAME_SIGN = /[\w$.@-]/;
const scrub = createScrub();

/** Where a silencing call begins, with the name before it, as in `it.skip(`. A long name is left out whole: half of it could be half a secret. */
function callStart(text) {
  const found = firstOf(SILENCING_CALLS, text);
  // Empty when nothing was found: `found` is Infinity then.
  const before = text.slice(Math.max(0, found - MAX_NAME - 1), found);
  let start = before.length;
  while (start > 0 && NAME_SIGN.test(before[start - 1])) start -= 1;
  const length = before.length - start;
  return length > MAX_NAME ? found : found - length;
}

/** What silences a checker in a line, as a short text that is safe to quote, or '' when there is none. */
function pieceOf(line) {
  const text = flatten(line.replaceAll(/\p{Cf}/gu, ''));
  const word = firstOf(SILENCING_COMMENTS, text);
  const mark = word === Infinity ? -1 : commentStart(text, word);
  // Scrubbed before it is cut, or half a secret could slip through.
  const piece = scrub(text.slice(Math.min(mark < 0 ? word : mark, callStart(text))));
  if (hasCredential(piece)) return '';
  return [...flatten(piece.replaceAll(/["'`]/g, ''))].slice(0, MAX_PIECE).join('').trim();
}

/** src/decisions.mjs reads this sentence, and the short one of older nights. */
function silencedReason(name, line) {
  const piece = pieceOf(line);
  return `${name}: silences a checker${piece && ` with "${piece}". Leave that out, also when the lines around it have it.`}`;
}

function checkFile(file, allowTests) {
  const name = file.path ?? file.oldPath;
  const reasons = [file.path, file.oldPath]
    .filter((path) => path !== null && isProtected(path, allowTests))
    .map((path) => `${path}: protected path`);
  if (replacesTool(file)) reasons.push(`${name}: takes the place of a tool`);
  if (file.binary) reasons.push(`${name}: binary file`);
  if (file.mode === '120000') reasons.push(`${name}: symlink`);
  if (file.path === null) reasons.push(`${name}: deleted file`);
  const silencing = silencingLine(file);
  if (silencing !== undefined) reasons.push(silencedReason(name, silencing));
  if (file.added.some(hasCredential)) reasons.push(`${name}: looks like a credential`);
  return reasons;
}

/** Returns why a parsed diff is refused, sorted; an empty list means it is allowed. */
export function checkDiff(files, { maxLines = 120, allowTests = false } = {}) {
  if (files.length === 0) return ['empty diff'];
  const reasons = files.flatMap((file) => checkFile(file, allowTests));
  const changed = files.reduce((sum, file) => sum + file.added.length + file.removed.length, 0);
  if (changed > maxLines) {
    const names = files.map((file) => file.path ?? file.oldPath).join(', ');
    reasons.push(`${names}: ${changed} changed lines, limit is ${maxLines}`);
  }
  return [...new Set(reasons)].sort((a, b) => a.localeCompare(b));
}
