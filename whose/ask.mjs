export const USAGE = `Usage: npm run whose -- owner/repo [number]
  Says whose fault the red pull requests of a public repository are, by GitHub's own results.
  Without a number it takes the newest red ones, at most 10.
  Instead of owner/repo, a link works too: https://github.com/owner/repo or https://github.com/owner/repo/pull/123`;

const LINK = 'https://github.com/';
const OWNER = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;
const NAME = /^[\w.-]{1,100}$/;
const NUMBER = /^[1-9]\d{0,8}$/;
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.';

/** The same text, put together from our own letters: nothing that was typed gets into an address itself. */
const spell = (text) => [...text].map((letter) => LETTERS.charAt(LETTERS.indexOf(letter))).join('');

/** What was typed as its parts, or null when it is neither owner/repo nor a link to github.com. */
function split(where) {
  if (!where.startsWith(LINK)) {
    const [owner, name, ...rest] = where.split('/');
    return rest.length === 0 ? { owner, name } : null;
  }
  const path = where.slice(LINK.length);
  const [owner, name, ...rest] = (path.endsWith('/') ? path.slice(0, -1) : path).split('/');
  if (rest.length === 0) return { owner, name };
  return rest.length === 2 && rest[0] === 'pull' ? { owner, name, linked: rest[1] } : null;
}

const isName = (name) => NAME.test(name) && name !== '.' && name !== '..';

/** The command line as { owner, name, number }, where the number is null for all pull requests. Null when it makes no sense. */
export function parseArguments(argv) {
  if (argv.length < 1 || argv.length > 2) return null;
  const { owner = '', name = '', linked } = split(argv[0]) ?? {};
  if (!OWNER.test(owner) || !isName(name) || (linked !== undefined && argv.length === 2)) return null;
  const typed = linked ?? argv[1];
  if (typed !== undefined && !NUMBER.test(typed)) return null;
  return { owner: spell(owner), name: spell(name), number: typed === undefined ? null : Number(typed) };
}
