import { checkDiff, isTestPath } from './guards.mjs';
import { byCodeUnit } from './order.mjs';

// Sticky, so that a text is read once from its start to its end, however long its lines are.
const PIECE = /[\p{L}\p{M}\p{N}_]+|\s+|[^]/uy;
const IMPORT = /^[ \t]*(?:from[ \t]+([.\w]+)[ \t]+)?import(?=[ \t(*\\])/;
const NAME = /^(?:[\w.]+|\*)(?: as \w+)?$/;
const IGNORED = new Set([',', '(', ')']);

function lineEnd(text, from) {
  const end = text.indexOf('\n', from);
  return end < 0 ? text.length : end;
}

/** One that is not closed among the changed lines goes to the end of its line. What follows is read as code again. */
function readLongString(text, start, mark) {
  const close = text.indexOf(mark, start);
  const end = close < 0 ? lineEnd(text, start) : close;
  const lines = text.slice(start, end).split('\n').map((line) => line.trim());
  return { token: `"""${lines.join('\n')}${close < 0 ? '' : '"""'}`, end: close < 0 ? end : end + mark.length };
}

function readString(text, start) {
  const quote = text[start];
  const long = quote.repeat(3);
  if (text.startsWith(long, start)) return readLongString(text, start + long.length, long);
  let end = start + 1;
  while (end < text.length && text[end] !== quote && text[end] !== '\n') end += text[end] === '\\' ? 2 : 1;
  const isClosed = text[end] === quote;
  // With the other kind of quotes around it, a quote inside needs no backslash.
  const body = text.slice(start + 1, end).replaceAll(/\\([^])/g, (whole, char) => (char === '"' || char === "'" ? char : whole));
  return { token: isClosed ? `"${body}"` : `"${body.trimEnd()}`, end: end + 1 };
}

const isLineJoin = (text, at) => text[at] === '\\' && /^\r?(?:\n|$)/.test(text.slice(at + 1, at + 3));

/** The token at this place and where the next one starts. What does not count is ''. */
function readToken(text, at) {
  if (text[at] === '"' || text[at] === "'") return readString(text, at);
  if (text[at] === '#') {
    const end = lineEnd(text, at);
    return { token: `#${text.slice(at + 1, end).trim()}`, end };
  }
  PIECE.lastIndex = at;
  const [piece] = PIECE.exec(text);
  const isIgnored = IGNORED.has(piece) || piece.trim() === '' || isLineJoin(text, at);
  return { token: isIgnored ? '' : piece, end: at + piece.length };
}

function tokensOf(text) {
  const tokens = [];
  let at = 0;
  while (at < text.length) {
    const { token, end } = readToken(text, at);
    if (token !== '') tokens.push(token);
    at = end;
  }
  return tokens;
}

function splitComment(line) {
  const hash = line.indexOf('#');
  return hash < 0 ? [line.trim(), null] : [line.slice(0, hash).trim(), line.slice(hash + 1).trim()];
}

/** The text and the comments of the import that starts here, or null when its end is not among the changed lines. */
function collectImport(lines, start, headLength) {
  const codes = [];
  const comments = [];
  for (let next = start; next < lines.length; next += 1) {
    const [code, comment] = splitComment(next === start ? lines[start].slice(headLength) : lines[next]);
    if (next > start && (code.includes('(') || IMPORT.test(lines[next]))) return null;
    const isJoined = code.endsWith('\\');
    codes.push(isJoined ? code.slice(0, -1) : code);
    if (comment !== null) comments.push(comment);
    const isInBrackets = codes[0].startsWith('(') && !code.endsWith(')');
    if (!isJoined && !isInBrackets) return { code: codes.join(' ').trim(), comments, next: next + 1 };
  }
  return null;
}

/** The names that an import lists, or null when something else stands among them. */
function namesIn(code) {
  const list = code.startsWith('(') && code.endsWith(')') ? code.slice(1, -1) : code;
  const names = list.split(',').map((name) => name.trim().split(/\s+/).join(' ')).filter(Boolean);
  return names.length > 0 && names.every((name) => NAME.test(name)) ? names : null;
}

/** One entry for each name and comment of the import that starts at this line, or null when none does. */
function readImport(lines, start) {
  const head = IMPORT.exec(lines[start]);
  const found = head && collectImport(lines, start, head[0].length);
  const names = found && namesIn(found.code);
  if (!names) return null;
  const from = head[1] === undefined ? '' : `from ${head[1]} `;
  const owner = from || `import ${names.join(', ')} `;
  const entries = [...names.map((name) => `${from}import ${name}`), ...found.comments.map((comment) => `${owner}# ${comment}`)];
  return { entries, next: found.next };
}

/** The tokens of the code in their order, and the imports in an order of ours. */
function readSide(lines) {
  const imports = [];
  const code = [];
  let at = 0;
  while (at < lines.length) {
    const found = readImport(lines, at);
    if (found) imports.push(found.entries);
    else code.push(lines[at]);
    at = found?.next ?? at + 1;
  }
  return [tokensOf(code.join('\n')), imports.flat().sort(byCodeUnit)];
}

const isSame = (one, other) => one.length === other.length && one.every((item, index) => item === other[index]);

function isLaidOut({ path, oldPath, binary, removed, added }) {
  if (path === null || path !== oldPath || binary || removed.length + added.length === 0) return false;
  const [before, after] = [readSide(removed), readSide(added)];
  return before.every((part, index) => isSame(part, after[index]));
}

/**
 * Whether a parsed diff changes nothing but the layout: a second look that trusts nothing in the container. It cannot
 * see a changed indentation, nor what a comma or a bracket meant; comparing the syntax trees in recipes/checks.py does.
 * A diff does not show whose lines they are, so names that changed places count only when their whole import is in it.
 */
export const isLayoutOnly = (files) => files.length > 0 && files.every(isLaidOut);

const passesAsTest = (file) => isTestPath(file.path) && checkDiff([{ ...file, added: [], removed: [] }], { allowTests: true }).length === 0;

/** The file that a diff adds at this path, in a list. One that was there before is not added. */
export const addedAt = (files, path) => files.filter((file) => path !== null && file.path === path && file.oldPath === null);

/** The guards for the new test, which has a limit of its own, and for all other files. */
function checkApart(files, tests) {
  if (tests.length === 0) return checkDiff(files);
  const others = files.filter((file) => !tests.includes(file));
  return [...(others.length > 0 ? checkDiff(others) : []), ...checkDiff(tests, { allowTests: true })];
}

/** The guards for what one attempt changed. The file at the path `newTest` may be new or, in a later attempt, changed. */
export function checkEdits(files, newTest = null) {
  const isNewTest = ({ path, oldPath }) => newTest !== null && path === newTest && (oldPath === null || oldPath === newTest);
  return checkApart(files, files.filter(isNewTest));
}

/**
 * The guards for all that a fix adds to the author's commit: `laid` are the tests of which only the layout changed, and
 * `reasons` is why the rest is refused. With `paths`, only these tests may have another layout. Only at the path `newTest`
 * may a test be added.
 */
export function checkFix(files, paths = null, newTest = null) {
  const laid = files.filter((file) => (paths?.includes(file.path) ?? true) && isLayoutOnly([file]) && passesAsTest(file));
  const others = files.filter((file) => !laid.includes(file));
  const isAllLaid = laid.length > 0 && others.length === 0;
  return { laid: laid.map(({ path }) => path), reasons: isAllLaid ? [] : checkApart(others, addedAt(others, newTest)) };
}
