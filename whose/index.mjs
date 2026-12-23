import { parseArguments, USAGE } from './ask.mjs';
import { createRepository, Unread } from './github.mjs';
import { manyToText, oneToText } from './print.mjs';
import { examine, survey } from './survey.mjs';

const ANSWERED = 0;
const UNREADABLE = 1;
const MISUSED = 2;

async function answerOne(number, repository) {
  const one = await examine(await repository.pull(number), repository);
  if (one.state === 'unread') throw new Unread(one.why);
  return { text: oneToText(one), code: one.why ? UNREADABLE : ANSWERED };
}

async function answerAll(repository) {
  const { pulls, isAll } = await repository.openPulls();
  if (pulls.length === 0) return { text: 'There are no open pull requests.', code: ANSWERED };
  const { seen, why } = await survey(pulls, repository);
  if (seen.length === 0) throw new Unread(why);
  const isAnswered = seen.some((one) => !one.why);
  return { text: manyToText({ seen, total: pulls.length, isAll, why }), code: isAnswered ? ANSWERED : UNREADABLE };
}

/** Resolves to the exit code: 0 answered, 1 could not read, 2 wrong arguments. `options` replaces the outside world in tests. */
export async function main(argv, { env = process.env, fetch = globalThis.fetch, print = console.log, warn = console.error } = {}) {
  const wanted = parseArguments(argv);
  if (!wanted) {
    warn(USAGE);
    return MISUSED;
  }
  const { owner, name, number } = wanted;
  const repository = createRepository({ fetch, token: (env.GITHUB_TOKEN ?? '').trim(), owner, name });
  try {
    const { text, code } = await (number === null ? answerAll(repository) : answerOne(number, repository));
    print(text);
    return code;
  } catch (error) {
    if (!(error instanceof Unread)) throw error;
    warn(`${owner}/${name}${number === null ? '' : ` ${number}`}: ${error.message}`);
    return UNREADABLE;
  }
}

if (import.meta.main ?? process.argv[1] === import.meta.filename) {
  process.exitCode = await main(process.argv.slice(2));
}
