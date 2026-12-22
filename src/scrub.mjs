import { homedir } from 'node:os';

const SECRETS = [
  /gh[pousr]_[A-Za-z0-9]{16,}/g,
  /github_pat_\w{20,}/g,
  /sq[pua]_[A-Za-z0-9]{16,}/g,
  /(?<![A-Za-z0-9])sk-[\w-]{16,}/g, // OpenAI and Anthropic
  /AIza[\w-]{30,}/g,
  /(?:AKIA|ASIA)[0-9A-Z]{16}/g,
];
// Any account's home folder, for paths that come from a tool and not from us.
const HOMES = /(?:[A-Za-z]:)?[\\/]{1,2}(?:Users|home)[\\/]{1,2}[^\\/\s"'<>]+/gi;
const SHORTEST_SECRET = 8;

const literal = (text) => text.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);

// These end in a letter or a dash, yet a path can start right after them.
const LEAD_INS = [
  String.raw`\\[nrt]`, // a line break or tab, escaped as in JSON
  String.raw`(?:(?!\s)\p{Cc}|1b|033)\[[\d;]{0,12}[mK]`, // a terminal color, raw or escaped
  String.raw`(?:^|[\s"'=,(])[-_]{1,2}[A-Z]?`, // a flag as in -I/app, a removed line of a diff, emphasis
  String.raw`file:[\\/]{2,4}localhost`,
].join('|');
// A path that starts with a slash may be the tail of another one, or the host of a web address.
const BEFORE_SLASH = String.raw`(?:(?<![\w.~\\/-])(?<!https?:)|(?<=${LEAD_INS}))[\\/]{1,6}`;
// A drive letter starts a path even after a slash, as in file:///C:/.
const BEFORE_DRIVE = String.raw`(?:(?<!\w)|(?<=${LEAD_INS}))`;
// Punctuation ends a path unless the name goes on after it, as in app-2 and app.old.
const AFTER = '(?![-.+@%~_]*[a-z0-9])';

/** Matches a folder as a whole path, however its separators are written: either slash, and doubled as in JSON. */
function folderPattern(folder) {
  const parts = folder.split(/[\\/]+/).filter(Boolean).map(literal);
  const before = /^[\\/]/.test(folder) ? BEFORE_SLASH : BEFORE_DRIVE;
  return new RegExp(before + parts.join(String.raw`[\\/]{1,2}`) + AFTER, 'giu');
}

/** Cleans every string in a JSON-like value: everything Redeye publishes or leaves in `runs` passes through here. */
export function createScrub({ secrets = [], root = process.cwd(), home = homedir() } = {}) {
  const known = secrets.filter((secret) => secret?.length >= SHORTEST_SECRET);
  const folders = [[folderPattern(root), '.'], [folderPattern(home), '~'], [HOMES, '~']];

  function clean(text) {
    const unnamed = known.reduce((out, secret) => out.replaceAll(secret, '***'), text);
    const masked = SECRETS.reduce((out, secret) => out.replace(secret, '***'), unnamed);
    return folders.reduce((out, [pattern, short]) => out.replace(pattern, short), masked);
  }

  return function scrub(value) {
    if (typeof value === 'string') return clean(value);
    // Without its stack, which is a list of local paths.
    if (value instanceof Error) return clean(value.message);
    if (Array.isArray(value)) return value.map(scrub);
    if (value === null || typeof value !== 'object') return value;
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, scrub(item)]));
  };
}
