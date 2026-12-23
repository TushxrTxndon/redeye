import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { clean, count, escapeMarkdown, stamp } from '../blackbox/text.mjs';
import { readJson, writeAtomic } from '../src/files.mjs';
import { byCodeUnit } from '../src/order.mjs';
import { parseArguments as parseProject } from './ask.mjs';
import { createRepository, Unread } from './github.mjs';
import { survey } from './survey.mjs';

const ANSWERS = 'eval/census.json';
const PAGE = 'docs/CENSUS.md';
const USAGE = `Usage: npm run census -- [eval/<file>] [--write]
  Asks whose fault the red pull requests of many public projects are. The file in eval/ lists one owner/repo per line.
  The answers are saved in ${ANSWERS}. Without a file the saved ones are used and nobody is asked.
  --write  write the page to ${PAGE} instead of printing it`;

const VERDICTS = ['inherited', 'own', 'unknown'];
const PLACES = ['own', 'shared', 'missing', 'unclear', 'silent'];
/** For one project. It keeps 45 projects below the 5,000 that GitHub allows in an hour with a token. */
const MAX_REQUESTS = 100;
const LIMIT_WHY = "GitHub's limit was used up.";
const STOPPED_WHY = `Stopped after ${MAX_REQUESTS} requests, the most for one project.`;

/** The command line, or null when it makes no sense. Only the name of a file is taken, never a path. */
export function parseArguments(argv) {
  try {
    const { values, positionals } = parseArgs({ args: argv, options: { write: { type: 'boolean' } }, allowPositionals: true });
    if (positionals.length > 1) return null;
    const list = positionals.length === 1 ? /^eval[\\/]([^\\/]+)$/.exec(positionals[0])?.[1] : null;
    return list === undefined ? null : { list, write: values.write ?? false };
  } catch {
    return null;
  }
}

/** `wanted` is only compared. The path that is opened is made from the name in the listing. */
function readList(folder, wanted) {
  const dir = join(folder, 'eval');
  const listed = readdirSync(dir, { withFileTypes: true }).find((entry) => entry.isFile() && entry.name === wanted);
  if (!listed) throw new Error('there is no such file in eval/');
  return readFileSync(join(dir, listed.name), 'utf8');
}

/** The projects in a list, each once: GitHub does not tell upper from lower case. */
function projectsIn(text) {
  const projects = new Map();
  for (const [at, line] of text.split('\n').map((one) => one.trim()).entries()) {
    if (line === '' || line.startsWith('#')) continue;
    const project = parseProject([line]);
    if (project?.number !== null) throw new Error(`line ${at + 1} of the list is not owner/repo`);
    const key = `${project.owner}/${project.name}`.toLowerCase();
    if (!projects.has(key)) projects.set(key, project);
  }
  if (projects.size === 0) throw new Error('the list names no project');
  return [...projects.values()];
}

/** Numbers and names of checks only: no title, no person, no link. */
function toSaved({ number, verdict, isStandIn = false, ...one }) {
  const names = PLACES.map((place) => [place, (one[place] ?? []).map((name) => clean(name))]);
  return { number, verdict, ...Object.fromEntries(names), isStandIn };
}

/** `lookedAt` is null when nothing could be read. A `why` next to a number says that something is missing. */
function toRow({ owner, name }, { seen, why }) {
  const project = `${owner}/${name}`;
  if (seen.length === 0 && why) return { project, why, lookedAt: null, red: null, pulls: [] };
  const pulls = seen.filter(({ state }) => state === 'red').map(toSaved);
  return { project, why, lookedAt: seen.length, red: pulls.length, pulls };
}

async function look(repository) {
  try {
    const { pulls } = await repository.openPulls();
    return await survey(pulls, repository);
  } catch (error) {
    if (error instanceof Unread) return { seen: [], why: error.message };
    throw error;
  }
}

async function readProject(project, { fetch, token }) {
  let used = 0;
  const counted = (url, options) => {
    used += 1;
    return fetch(url, options);
  };
  const repository = createRepository({ fetch: counted, token, ...project, maxRequests: MAX_REQUESTS });
  const { seen, why } = await look(repository);
  const isStopped = used >= MAX_REQUESTS;
  const isLimitUsedUp = repository.isSpent() && !isStopped;
  // What `whose` says here names an hour, which means nothing to a later reader.
  const spentWhy = isStopped ? STOPPED_WHY : LIMIT_WHY;
  return { row: toRow(project, { seen, why: why && repository.isSpent() ? spentWhy : why }), isLimitUsedUp };
}

/** Asks about one project after the other, until GitHub's limit is used up. */
async function takeCensus(projects, { fetch, token, now }) {
  const readAt = new Date(now()).toISOString();
  const rows = [];
  let isOver = false;
  for (const project of projects) {
    if (isOver) {
      rows.push(toRow(project, { seen: [], why: LIMIT_WHY }));
      continue;
    }
    const { row, isLimitUsedUp } = await readProject(project, { fetch, token });
    rows.push(row);
    isOver = isLimitUsedUp;
  }
  return { readAt, projects: rows };
}

function isProjectName(text) {
  if (typeof text !== 'string') return false;
  const project = parseProject([text]);
  return project !== null && text === `${project.owner}/${project.name}`;
}

function isRow(row) {
  if (!isProjectName(row?.project) || !Array.isArray(row.pulls)) return false;
  if (!row.pulls.every((pull) => VERDICTS.includes(pull?.verdict))) return false;
  if (row.lookedAt === null) return typeof row.why === 'string' && row.pulls.length === 0;
  return Number.isSafeInteger(row.lookedAt) && row.lookedAt >= row.red && row.red === row.pulls.length;
}

function checkSaved(saved) {
  const isGood = !Number.isNaN(Date.parse(saved?.readAt)) && Array.isArray(saved.projects) && saved.projects.every(isRow);
  if (!isGood) throw new Error(`${ANSWERS} is missing or not in the form that the census writes`);
  return saved;
}

const wasRead = ({ lookedAt }) => lookedAt !== null;
const tally = (pulls, wanted) => pulls.filter(({ verdict }) => verdict === wanted).length;
const percent = (part, whole) => `(${Math.round((100 * part) / whole)}%)`;

/** Only for those without a verdict: one that is broken by itself can have such a check too. */
function missingNote(pulls) {
  const incomparable = pulls.filter(({ verdict, missing }) => verdict === 'unknown' && missing?.length > 0).length;
  return incomparable === 0 ? '' : ` For ${incomparable} of these, a red check has no result on the base, so there is nothing to compare it with.`;
}

function headline(pulls, projects) {
  if (projects === 0) return ['**No project could be checked.**'];
  const where = `in ${count(projects, 'project')}`;
  if (pulls.length === 0) return [`**No red pull requests ${where}.**`];
  const [inherited, own, unknown] = VERDICTS.map((verdict) => tally(pulls, verdict));
  const all = pulls.length;
  return [
    `**${count(all, 'red pull request')} ${where}. For ${inherited} of them ${percent(inherited, all)} every red check was red on the base `
      + 'already: probably not their fault.**',
    '',
    `Broken by the pull request itself: ${own} ${percent(own, all)}. Cannot tell: ${unknown} ${percent(unknown, all)}.${missingNote(pulls)}`,
  ];
}

function uncheckedNote(projects) {
  const unchecked = projects.filter((row) => !wasRead(row)).length;
  if (unchecked === 0) return [];
  return ['', `${unchecked} of the ${count(projects.length, 'project')} on the list ${unchecked === 1 ? 'was' : 'were'} not checked. `
    + 'The numbers above leave that out.'];
}

/** Those that were not checked come last. */
function byNotTheirFault(a, b) {
  const [first, second] = [a, b].map((row) => (wasRead(row) ? tally(row.pulls, 'inherited') : -1));
  return second - first || byCodeUnit(a.project, b.project);
}

function tableRow(row) {
  const cells = wasRead(row)
    ? [row.lookedAt, row.red, ...VERDICTS.map((verdict) => tally(row.pulls, verdict))]
    : [`not checked: ${escapeMarkdown(row.why)}`, '-', '-', '-', '-'];
  return `| \`${row.project}\` | ${cells.join(' | ')} |`;
}

/** One line for each reason, because many projects can share one. */
function gapsNote(rows) {
  const gaps = rows.filter((row) => wasRead(row) && row.why);
  if (gaps.length === 0) return [];
  const lines = [...Map.groupBy(gaps, ({ why }) => why)].map(([why, group]) => {
    const names = group.map(({ project }) => `\`${project}\``).join(', ');
    return `- ${escapeMarkdown(why)} ${count(group.length, 'project')}: ${names}`;
  });
  return ['', 'Not everything could be read here, so these rows may be too low:', '', ...lines];
}

/** The whole page. Every number in it is counted here from the saved answers. */
export function render(saved) {
  const { readAt, projects } = checkSaved(saved);
  const rows = projects.toSorted(byNotTheirFault);
  const pulls = rows.flatMap((row) => row.pulls);
  const standIns = pulls.filter(({ isStandIn }) => isStandIn).length;
  return [
    '# Census: whose fault are red pull requests?',
    '',
    `Written by \`npm run census -- --write\` from [${ANSWERS}](../${ANSWERS}). Do not edit it by hand.`,
    '',
    ...headline(pulls, rows.filter(wasRead).length),
    ...uncheckedNote(rows),
    '',
    '| Project | Looked at | Red | Not their fault | Own | Cannot tell |',
    '| --- | --- | --- | --- | --- | --- |',
    ...rows.map(tableRow),
    ...gapsNote(rows),
    '',
    '## How to read this',
    '',
    '- Each red check is compared with the check of the same name on the commit where the pull request left its base branch. '
      + 'One that passed there makes it "own". If all of them failed there too, it counts as not their fault. '
      + 'Everything else is "cannot tell", also when the base could not be read. [All the rules](../whose/README.md).',
    '- If that commit was never tested, the newest tested one among the last 5 of the base branch takes its place. '
      + `That was so for ${standIns} of the red ones.`,
    '- Only the names of the checks are compared, not their errors. A check that was red already can also hide an error of the pull request.',
    "- These are GitHub's results only. Redeye did not run the tests.",
    '- At most the 10 newest red pull requests of each project count, and "looked at" ends with the last of them.',
    '- We chose the list of projects. It is no random sample, so the percentages say nothing about other projects.',
    `- Read from GitHub on ${stamp(Date.parse(readAt))}.`,
  ].join('\n');
}

/** Resolves to the exit code: 0 answered, 1 could not read, 2 wrong arguments. `options` replaces the outside world in tests. */
export async function main(argv, options = {}) {
  const { folder = process.cwd(), env = process.env, fetch = globalThis.fetch, now = Date.now, print = console.log, warn = console.error } = options;
  const wanted = parseArguments(argv);
  if (!wanted) {
    warn(USAGE);
    return 2;
  }
  const answers = join(folder, ANSWERS);
  try {
    if (wanted.list !== null) {
      const census = await takeCensus(projectsIn(readList(folder, wanted.list)), { fetch, token: (env.GITHUB_TOKEN ?? '').trim(), now });
      writeAtomic(answers, `${JSON.stringify(census, null, 2)}\n`);
    }
    const saved = readJson(answers, null);
    const text = render(saved);
    if (wanted.write) writeAtomic(join(folder, PAGE), `${text}\n`);
    print(wanted.write ? `Written to ${PAGE}.` : text);
    return saved.projects.some(wasRead) ? 0 : 1;
  } catch (error) {
    warn(`census: ${error.message}`);
    return 1;
  }
}

if (import.meta.main ?? process.argv[1] === import.meta.filename) {
  process.exitCode = await main(process.argv.slice(2));
}
