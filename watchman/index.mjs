import { spawn } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { keepWatch } from './watchman.mjs';

const USAGE = `Usage: npm run night -- [--plug <1 to 9> [--during repair]]
  Runs "watch" and starts it again when it dies, until the hours of the night are over.
  --plug <number>  also kill it that many times, in the first third of the night, each time in another flight
  --during repair  kill it only while Tirion is at work on a repair`;

/** The command line as { plug, during }, or null when it makes no sense. */
export function parseArguments(argv) {
  try {
    const options = { plug: { type: 'string' }, during: { type: 'string' } };
    const { plug = '0', during = null } = parseArgs({ args: argv, options }).values;
    const isUsable = argv.length === 0 || (/^[1-9]$/.test(plug) && (during === null || during === 'repair'));
    return isUsable ? { plug: Number(plug), during } : null;
  } catch {
    return null;
  }
}

/** Resolves to the exit code. `options` replaces the outside world in tests. */
export async function main(argv, options = {}) {
  const { print = console.log } = options;
  const wanted = parseArguments(argv);
  if (!wanted) {
    print(USAGE);
    return 2;
  }
  return keepWatch({
    env: process.env, file: 'redeye.config.json', spawn, sleep: delay, now: Date.now, random: randomInt, signals: process,
    ...options, ...wanted, print,
  });
}

if (import.meta.main ?? process.argv[1] === join(import.meta.dirname, 'index.mjs')) {
  process.exitCode = await main(process.argv.slice(2));
}
