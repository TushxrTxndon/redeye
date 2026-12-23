import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { runIdOf } from '../blackbox/night.mjs';
import { writeAtomic } from '../src/files.mjs';
import { toMarkdown } from './markdown.mjs';
import { loadNight } from './night.mjs';
import { END, putBetween, START } from './readme.mjs';

const USAGE = `Usage: npm run results -- [<runId>] [--write]
  Prints the result of a recorded night in runs/ as Markdown. Without a run id it takes the longest finished one.
  --write  put it into README.md, between ${START} and ${END}`;

/** The command line, or null when it makes no sense. Only a run id is taken, never a path. */
export function parseArguments(argv) {
  try {
    const { values, positionals } = parseArgs({ args: argv, options: { write: { type: 'boolean' } }, allowPositionals: true });
    const [runId = null] = positionals;
    if (positionals.length > 1 || (runId !== null && runIdOf(runId) !== runId)) return null;
    return { runId, write: values.write ?? false };
  } catch {
    return null;
  }
}

/** Returns the exit code. */
export function main(argv, { folder = process.cwd(), print = console.log, warn = console.warn } = {}) {
  const wanted = parseArguments(argv);
  if (!wanted) {
    warn(USAGE);
    return 2;
  }
  try {
    const night = loadNight(join(folder, 'runs'), wanted.runId, warn);
    const text = toMarkdown(night);
    if (!wanted.write) {
      print(text);
      return 0;
    }
    const path = join(folder, 'README.md');
    writeAtomic(path, putBetween(readFileSync(path, 'utf8'), text));
    print(`README.md now has the result of night ${night.runId}.`);
    return 0;
  } catch (error) {
    warn(`results: ${error.message}${wanted.write ? '. README.md was not changed.' : ''}`);
    return 1;
  }
}

if (import.meta.main ?? process.argv[1] === join(import.meta.dirname, 'index.mjs')) {
  process.exitCode = main(process.argv.slice(2));
}
