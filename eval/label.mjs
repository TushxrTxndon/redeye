import { join } from 'node:path';
import { loadConfig } from '../src/config.mjs';
import { run } from '../src/exec.mjs';
import { writeAtomic } from '../src/files.mjs';
import { createScrub } from '../src/scrub.mjs';

const TARGET = ['targets', 'arrow', 'redeye.config.json'];
export const LABELS = ['eval', 'arrow-mirror.json'];
// The same conclusions as in src/github.mjs, spelled as GitHub's REST answers spell them.
const RED = new Set(['failure', 'timed_out', 'startup_failure', 'action_required']);
// Such a job ended without saying anything about the code.
const NO_RESULT = new Set(['cancelled', 'stale']);
// It judges the quality of the code and not whether the tests pass, so it is recorded but never decides a label.
const SONAR = /sonar/i;

const isRed = ({ conclusion }) => RED.has(conclusion);
export const isTestJob = ({ name }) => !SONAR.test(name);
const namesOf = (jobs) => [...new Set(jobs.map(({ name }) => name))];
const redTests = (jobs) => namesOf(jobs.filter((job) => isTestJob(job) && isRed(job)));

/** Whose fault the red test jobs are, from GitHub's job results alone. Redeye has no say in it. */
export function labelOf(checks, baseChecks) {
  const red = redTests(checks);
  if (red.length === 0) throw new Error('no test job is red, so there is nobody to blame');
  const redOnBase = redTests(baseChecks);
  return red.every((name) => redOnBase.includes(name)) ? 'inherited' : 'pr-fault';
}

/** Why GitHub's results do not prove a label, or null when they do. A null conclusion is a job that still runs. */
function doubtAbout(jobs, baseJobs) {
  if (jobs.length === 0) return 'GitHub has no job results for it.';
  const running = jobs.filter(({ conclusion }) => conclusion === null);
  if (running.length > 0) return `These jobs have not finished: ${namesOf(running).join(', ')}.`;
  const red = redTests(jobs);
  if (red.length === 0) return jobs.some(isRed) ? 'Only SonarQube is red, which is not a test job.' : 'No test job is red.';
  const silent = jobs.filter((job) => isTestJob(job) && NO_RESULT.has(job.conclusion));
  if (silent.length > 0) return `These test jobs ended without a result: ${namesOf(silent).join(', ')}.`;
  const known = namesOf(baseJobs.filter((job) => isRed(job) || job.conclusion === 'success'));
  const unknown = red.filter((name) => !known.includes(name));
  return unknown.length > 0 ? `The base has no result to compare with for: ${unknown.join(', ')}.` : null;
}

/** Reads every open pull request. Each is compared with the commit where it left the base branch, as Redeye does. */
export async function readLabels({ repo, base, run: runProgram, now = Date.now }) {
  const get = async (path, ...flags) => JSON.parse(await runProgram('gh', ['api', ...flags, `repos/${repo}/${path}`]));
  const pages = (path) => get(path, '--paginate', '--slurp');
  const bases = {};

  async function jobsOf(sha) {
    const runs = (await pages(`commits/${sha}/check-runs?per_page=100`)).flatMap((page) => page.check_runs);
    return runs.map(({ name, status, conclusion }) => ({ name, conclusion: status === 'completed' ? conclusion : null }));
  }

  async function readOne({ number, head: { sha, ref } }) {
    const { merge_base_commit: { sha: start } } = await get(`compare/${encodeURIComponent(base)}...${sha}`);
    bases[start] ??= await jobsOf(start);
    const jobs = await jobsOf(sha);
    const known = { number, sha, base: start, jobs, readAt: new Date(now()).toISOString() };
    const why = ref.startsWith('redeye/') ? 'Redeye opened it.' : doubtAbout(jobs, bases[start]);
    return why === null ? { ...known, label: labelOf(jobs, bases[start]) } : { ...known, why };
  }

  const pulls = (await pages(`pulls?state=open&base=${encodeURIComponent(base)}&per_page=100`)).flat();
  const read = [];
  for (const pull of pulls.toSorted((a, b) => a.number - b.number)) read.push(await readOne(pull));
  return {
    repo, base, readAt: new Date(now()).toISOString(), bases,
    labels: read.filter(({ label }) => label), unlabelled: read.filter(({ why }) => why),
  };
}

/** Works every label out again from the jobs beside it, so that one changed by hand is noticed. */
export function checkLabels(file) {
  if (file === null) throw new Error('there are no labels yet: run "node eval/label.mjs" first');
  for (const { number, jobs, base, label } of file.labels) {
    const baseJobs = file.bases[base] ?? [];
    if (doubtAbout(jobs, baseJobs) !== null || labelOf(jobs, baseJobs) !== label) {
      throw new Error(`the label of #${number} does not follow from the jobs that are recorded with it`);
    }
  }
  return file;
}

const USAGE = `Usage: node eval/label.mjs
It takes no options: it asks GitHub about the repository in ${TARGET.join('/')} and writes ${LABELS.join('/')}.`;

/** Resolves to the exit code. `options` replaces the outside world in tests. */
export async function main(args, options = {}) {
  const { folder = process.cwd(), run: runProgram = run, now, print = console.log, warn = console.warn } = options;
  if (args.length > 0) {
    warn(USAGE);
    return 2;
  }
  try {
    // An empty environment, because no token is needed here.
    const { target: { repo, base } } = loadConfig({ env: {}, file: join(folder, ...TARGET) });
    const file = await readLabels({ repo, base, run: runProgram, now });
    writeAtomic(join(folder, ...LABELS), `${JSON.stringify(file, null, 2)}\n`);
    print(`${file.labels.length} labelled, ${file.unlabelled.length} without a label. Commit ${LABELS.join('/')} before the scored run.`);
    return 0;
  } catch (error) {
    warn(createScrub()(`label: ${error.message}`));
    return 1;
  }
}

if (import.meta.main ?? process.argv[1] === join(import.meta.dirname, 'label.mjs')) {
  process.exitCode = await main(process.argv.slice(2));
}
