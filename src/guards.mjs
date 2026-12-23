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
  /\.(?:test|spec)\.[^/]*$/,
  /(?:^|\/)test_[^/]*\.py$/,
  /_test\.py$/,
  /(?:^|\/)conftest\.py$/,
];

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

const SILENCERS = [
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

export const isTestPath = (path) => matches(TEST_PATHS, normalize(path));
export const hasCredential = (text) => matches(CREDENTIALS, text);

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

function checkFile(file, allowTests) {
  const name = file.path ?? file.oldPath;
  const reasons = [file.path, file.oldPath]
    .filter((path) => path !== null && isProtected(path, allowTests))
    .map((path) => `${path}: protected path`);
  if (replacesTool(file)) reasons.push(`${name}: takes the place of a tool`);
  if (file.binary) reasons.push(`${name}: binary file`);
  if (file.mode === '120000') reasons.push(`${name}: symlink`);
  if (file.path === null) reasons.push(`${name}: deleted file`);
  if (file.added.some((line) => matches(SILENCERS, line))) reasons.push(`${name}: silences a checker`);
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
