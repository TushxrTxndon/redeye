import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { writeAtomic } from '../src/files.mjs';
import { readNights } from './nights.mjs';
import { emptyPage, nightPage, recordingPath } from './page.mjs';
import { describeNight } from './report.mjs';
import { count } from './text.mjs';

const ASSETS = ['style.css', 'player.mjs', 'replay.mjs'];

function copy(from, to) {
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(from, to);
}

/** A finished watch is the night itself; a `once` after it was only a look at a few pull requests. */
const frontOf = (nights) => nights.find(({ isWatch }) => isWatch) ?? nights[0];

/** Builds the site from what is in `runs`, and nothing else, so the same nights give the same bytes. */
export function buildSite({ runs, out, warn }) {
  const nights = readNights(runs, warn).map(describeNight)
    .map((night) => ({ ...night, hasTrace: existsSync(join(runs, `${night.runId}-trace.jsonl`)) }));
  for (const name of ASSETS) copy(join(import.meta.dirname, name), join(out, name));
  for (const night of nights) {
    const { runId, hasLog, hasTrace, recording } = night;
    const others = nights.filter((other) => other !== night);
    writeAtomic(join(out, 'nights', `${runId}.html`), nightPage(night, others, '../'));
    copy(join(runs, `${runId}-summary.json`), join(out, 'raw', `${runId}-summary.json`));
    if (hasLog) copy(join(runs, `${runId}.jsonl`), join(out, 'raw', `${runId}.jsonl`));
    if (hasTrace) copy(join(runs, `${runId}-trace.jsonl`), join(out, 'raw', `${runId}-trace.jsonl`));
    if (recording) copy(join(runs, `${runId}-handover${recording}`), join(out, recordingPath(night)));
  }
  const front = frontOf(nights);
  writeAtomic(join(out, 'index.html'), front ? nightPage(front, nights.filter((night) => night !== front), './') : emptyPage());
  return nights.length;
}

const USAGE = 'Usage: npm run nightdesk\nIt takes no options: it reads runs/ and writes site/, both below the working directory.';

/** Returns the exit code. No path comes from `args`, so nobody can point the build at another folder. */
export function main(args, { folder = process.cwd(), print = console.log, warn = console.warn } = {}) {
  if (args.length > 0) {
    warn(USAGE);
    return 2;
  }
  try {
    const [runs, out] = [join(folder, 'runs'), join(folder, 'site')];
    print(`${count(buildSite({ runs, out, warn }), 'night')} written to ${out}`);
    return 0;
  } catch (error) {
    warn(`nightdesk: ${error.message}`);
    return 1;
  }
}

if (import.meta.main ?? process.argv[1] === join(import.meta.dirname, 'index.mjs')) {
  process.exitCode = main(process.argv.slice(2));
}
