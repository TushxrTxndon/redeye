import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { writeAtomic } from '../src/files.mjs';
import { boardPage } from './board.mjs';
import { readReceipts, warnUnused } from './followup.mjs';
import { SHARE } from './frame.mjs';
import { mailOf } from './mail.mjs';
import { nextOf, spanOf } from './next.mjs';
import { readNights } from './nights.mjs';
import { emptyPage, nightPage, recordingPath } from './page.mjs';
import { describeNight } from './report.mjs';
import { stripOf } from './strip.mjs';
import { count } from './text.mjs';
import { waysOf } from './ways.mjs';

const FONTS = ['b612-latin-400-normal.woff2', 'b612-latin-700-normal.woff2', 'b612-mono-latin-700-normal.woff2', 'OFL.txt'];
const ASSETS = ['style.css', 'favicon.svg', 'gaze.mjs', 'player.mjs', 'picture.mjs', 'airtime.mjs', 'listen.mjs', 'places.mjs', 'replay.mjs', 'tour.mjs', ...FONTS.map((name) => `fonts/${name}`)];

function copy(from, to) {
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(from, to);
}

/** The other forms of the report, at the addresses that its page links to. */
function writeWays(night, out) {
  const { mail, comic, board } = waysOf(night);
  writeAtomic(join(out, mail), mailOf(night));
  writeAtomic(join(out, comic), stripOf(night));
  writeAtomic(join(out, board), boardPage(night));
}

/** The longest finished watch is the night itself. A shorter one, or a `once`, was only a look at a few pull requests. An open night comes last. */
function frontOf(nights) {
  const finished = nights.filter(({ duration }) => duration !== null);
  const [longest] = finished.filter(({ isWatch }) => isWatch).toSorted((a, b) => b.duration - a.duration);
  return longest ?? finished[0] ?? nights[0];
}

/** Builds the site from what is in `runs`, the later checks in `receipts` and the `picture` for links, so the same nights give the same bytes. */
export function buildSite({ runs, receipts: folder, out, warn = console.warn, picture = join(import.meta.dirname, SHARE) }) {
  const receipts = readReceipts(folder, warn);
  const nights = readNights(runs, warn).map((night) => ({ ...describeNight({ ...night, receipts }), span: spanOf(night.shift) }))
    .map((night) => ({ ...night, hasTrace: existsSync(join(runs, `${night.runId}-trace.jsonl`)), hasDiary: existsSync(join(runs, `${night.runId}-watchman.jsonl`)) }));
  warnUnused(receipts, nights, warn);
  for (const name of ASSETS) copy(join(import.meta.dirname, name), join(out, name));
  for (const night of nights) {
    const { runId, hasLog, hasTrace, hasDiary, recording } = night;
    const others = nights.filter((other) => other !== night);
    writeAtomic(join(out, 'nights', `${runId}.html`), nightPage(night, others, '../'));
    writeWays(night, out);
    copy(join(runs, `${runId}-summary.json`), join(out, 'raw', `${runId}-summary.json`));
    if (hasLog) copy(join(runs, `${runId}.jsonl`), join(out, 'raw', `${runId}.jsonl`));
    if (hasTrace) copy(join(runs, `${runId}-trace.jsonl`), join(out, 'raw', `${runId}-trace.jsonl`));
    if (hasDiary) copy(join(runs, `${runId}-watchman.jsonl`), join(out, 'raw', `${runId}-watchman.jsonl`));
    if (recording) copy(join(runs, `${runId}-handover${recording}`), join(out, recordingPath(night)));
  }
  const front = frontOf(nights);
  // The picture shows a real night, so it never stands for a sample.
  const isShared = front?.sample === false && existsSync(picture);
  if (isShared) copy(picture, join(out, SHARE));
  writeAtomic(join(out, 'index.html'), front ? nightPage(front, nights.filter((night) => night !== front), './', isShared, nextOf(front, nights)) : emptyPage());
  return nights.length;
}

const USAGE = 'Usage: npm run nightdesk\nIt takes no options: it reads runs/ and docs/receipts/ and writes site/, all below the working directory.';

/** Returns the exit code. No path comes from `args`, so nobody can point the build at another folder. */
export function main(args, { folder = process.cwd(), print = console.log, warn = console.warn } = {}) {
  if (args.length > 0) {
    warn(USAGE);
    return 2;
  }
  try {
    const [runs, receipts, out] = [join(folder, 'runs'), join(folder, 'docs', 'receipts'), join(folder, 'site')];
    print(`${count(buildSite({ runs, receipts, out, warn }), 'night')} written to ${out}`);
    return 0;
  } catch (error) {
    warn(`nightdesk: ${error.message}`);
    return 1;
  }
}

if (import.meta.main ?? process.argv[1] === join(import.meta.dirname, 'index.mjs')) {
  process.exitCode = main(process.argv.slice(2));
}
