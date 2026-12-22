import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { readNight, runIdOf } from '../blackbox/night.mjs';
import { readJson, writeAtomic } from '../src/files.mjs';
import { checkLabels, LABELS } from './label.mjs';
import { judgeWithOmega, match, scoreNight } from './score.mjs';
import { headline, render } from './scorecard.mjs';
import { findTraps } from './traps.mjs';

const PAGE = 'docs/SCORECARD.md';
const USAGE = `Usage: node eval/index.mjs runs/<runId>-summary.json [--write ${PAGE}]
  Scores a recorded run in runs/ against the labels in ${LABELS.join('/')}.
  --write   write the page instead of printing it; ${PAGE} is the only place for it`;

/** The command line, or null when it makes no sense. What was typed is only compared, never used as a path. */
export function parseArguments(argv) {
  try {
    const { values, positionals } = parseArgs({ args: argv, options: { write: { type: 'string' } }, allowPositionals: true });
    const runId = positionals.length === 1 ? runIdOf(positionals[0]) : null;
    if (runId === null || ![undefined, PAGE].includes(values.write)) return null;
    return { runId, write: values.write !== undefined };
  } catch {
    return null;
  }
}

function readRun(folder, runId, repo) {
  const { summary } = readNight(join(folder, 'runs'), runId) ?? { summary: { ok: false, why: 'There is no summary.' } };
  if (!summary.ok) throw new Error(`run ${runId}: ${summary.why}`);
  const { shift } = summary.data;
  if (shift.repo !== repo) throw new Error(`the run is of ${shift.repo}, but the labels are of ${repo}`);
  return summary.data;
}

/** Two ways to the same number: if they disagree, neither may be published. */
async function crossCheck(night) {
  const passed = await judgeWithOmega(match(night).scored);
  const { right } = scoreNight(night);
  if (passed.length !== right) throw new Error(`Omega passed ${passed.length} cases, but ${right} were counted as right`);
}

/** Resolves to the exit code. `folder` and `tests` replace the working directory in tests. */
export async function main(argv, options = {}) {
  const { folder = process.cwd(), tests = folder, print = console.log, warn = console.warn } = options;
  const wanted = parseArguments(argv);
  if (!wanted) {
    warn(USAGE);
    return 2;
  }
  try {
    const labels = checkLabels(readJson(join(folder, ...LABELS), null));
    const summary = readRun(folder, wanted.runId, labels.repo);
    const night = { labels: labels.labels, results: summary.results };
    await crossCheck(night);
    const page = render({ labels, summary, traps: findTraps(tests) });
    if (wanted.write) writeAtomic(join(folder, PAGE), `${page}\n`);
    print(wanted.write ? `${headline(night)} Written to ${PAGE}` : page);
    return 0;
  } catch (error) {
    warn(`eval: ${error.message}`);
    return 1;
  }
}

if (import.meta.main ?? process.argv[1] === join(import.meta.dirname, 'index.mjs')) {
  process.exitCode = await main(process.argv.slice(2));
}
