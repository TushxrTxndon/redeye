import { parseArgs } from 'node:util';
import { flyByHand, forgetSession } from './by-hand.mjs';
import { chooseTargets, flyClean, inParallel, testKill } from './drill.mjs';
import { stopAll } from './flight.mjs';
import { newFolder, removeFolder } from './folder.mjs';
import { describeLine, hasPassed, introduction, table, USAGE, verdictOf } from './print.mjs';
import { writeReceipt } from './receipt.mjs';

const MISUSED = 2;
const INTERRUPTED = 130;
const OPTIONS = {
  'every-step': { type: 'boolean', default: false },
  at: { type: 'string' },
  'by-hand': { type: 'boolean', default: false },
  tirion: { type: 'boolean', default: false },
};

/** The command line as { mode, everyStep, at, byHand, realTirion }, or null when it makes no sense. */
export function parseOptions(argv) {
  let values;
  try {
    ({ values } = parseArgs({ args: argv, options: OPTIONS }));
  } catch {
    return null;
  }
  const { 'every-step': everyStep, at, 'by-hand': byHand, tirion: realTirion } = values;
  if (at === '' || [everyStep, at !== undefined, byHand].filter(Boolean).length > 1) return null;
  return { mode: ['drill', ...argv].join(' '), everyStep, at, byHand, realTirion };
}

/** Prints the end of every drill and resolves to the exit code. The folder stays only as evidence of a failure. */
async function conclude({ home, folder, say, ...facts }) {
  const { kills } = facts;
  const verdict = verdictOf(kills);
  const passed = kills.length > 0 && kills.every(hasPassed);
  const kept = kills.length > 0 && !passed;
  const receipt = await writeReceipt(home, { ...facts, verdict, passed });
  if (kills.length > 0) say(`${table(kills)}\n`);
  say(verdict);
  if (kept) say(`The flights are kept for a look: ${folder}`);
  else removeFolder(folder);
  say(`Receipt: ${receipt}`);
  return passed ? 0 : 1;
}

/** A step that does not exist is a slip of the keyboard, not evidence worth keeping. */
function chooseOrCleanUp(folder, steps, options) {
  try {
    return chooseTargets(steps, options);
  } catch (error) {
    removeFolder(folder);
    throw error;
  }
}

async function killAutomatically({ home, options, say, onLine, flyFirst }) {
  const { realTirion, mode } = options;
  const startedAt = new Date().toISOString();
  const folder = newFolder();
  say(`${introduction({ realTirion, folder })}\n`);
  say('A clean flight first, to learn the steps:');
  const clean = await flyFirst(folder, { realTirion, onLine });
  say(`The clean flight ${clean.status} after ${clean.steps.length} steps.\n`);
  const targets = chooseOrCleanUp(folder, clean.steps, options);
  const alone = targets.length === 1;
  say(alone ? `Now a flight that is killed in ${targets[0].step}:` : `Now ${targets.length} flights, each killed at a step of its own:`);
  const kills = await inParallel(targets, (target, index) =>
    testKill(folder, `${index + 1}-${target.step}`, target, { clean, realTirion, say, onLine: alone ? onLine : undefined }));
  return conclude({ home, folder, say, startedAt, mode, realTirion, clean, kills });
}

async function killByHand({ home, options, say, onLine, flyFirst, slow }) {
  const create = () => {
    const folder = newFolder();
    say(`${introduction({ ...options, folder })}\n`);
    return folder;
  };
  const { session, kills } = await flyByHand({ home, newFolder: create, realTirion: options.realTirion, say, onLine, flyFirst, slow });
  if (kills === null) return INTERRUPTED;
  forgetSession(home);
  const { folder, startedAt, realTirion, clean } = session;
  return conclude({ home, folder, say, startedAt, mode: options.mode, realTirion, clean, kills });
}

/**
 * Resolves to the exit code: 0 only if every check passed. Tests save time with `flyFirst`, which replaces the clean flight,
 * and `slow`, which gives a person time to stop a flight by hand.
 */
export async function main(argv, { home = process.cwd(), print = console.log, flyFirst = flyClean, slow = true } = {}) {
  const options = parseOptions(argv);
  if (!options) {
    print(USAGE);
    return MISUSED;
  }
  const onLine = (line) => {
    const text = describeLine(line);
    if (text) print(text);
  };
  try {
    return await (options.byHand ? killByHand : killAutomatically)({ home, options, say: print, onLine, flyFirst, slow });
  } catch (error) {
    print(`The drill could not be finished: ${error.message}`);
    return 1;
  }
}

if (import.meta.main ?? process.argv[1] === import.meta.filename) {
  const argv = process.argv.slice(2);
  if (!argv.includes('--by-hand')) {
    process.once('SIGINT', () => {
      stopAll();
      process.exit(INTERRUPTED);
    });
  }
  process.exitCode = await main(argv);
  // After an error, other flights may still be in the air.
  stopAll();
}
