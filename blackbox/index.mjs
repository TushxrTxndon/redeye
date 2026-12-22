import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { createGithubReader, createSonarReader } from './clients.mjs';
import { gatherHeld, heldChecks, heldGroups } from './held.mjs';
import { checkLog } from './log-checks.mjs';
import { longestNight, readNight, runIdOf, spanOf } from './night.mjs';
import { checkRecord } from './record-checks.mjs';
import { baseLinkOf, claimOf, gatherFacts, linksOf } from './record.mjs';
import { buildReport, isContradicted, toJson, toMarkdown, toText } from './report.mjs';
import { count } from './text.mjs';
import { unread } from './verdict.mjs';

const USAGE = `Usage: npm run blackbox -- [<runId> | runs/<runId>] [--offline] [--json | --markdown]
  Checks a recorded night in runs/ against GitHub and SonarQube. Without a night it takes the longest one in runs/.
  --offline   ask nobody: what needs the network is not checked
  --json      print the report as JSON
  --markdown  print the report as a Markdown table`;

/** The command line, or null when it makes no sense. */
export function parseArguments(argv) {
  const options = { offline: { type: 'boolean' }, json: { type: 'boolean' }, markdown: { type: 'boolean' } };
  try {
    const { values, positionals } = parseArgs({ args: argv, options, allowPositionals: true });
    if (positionals.length > 1 || (values.json && values.markdown)) return null;
    const runId = positionals.length === 1 ? runIdOf(positionals[0]) : null;
    if (positionals.length === 1 && runId === null) return null;
    return { runId, ...values };
  } catch {
    return null;
  }
}

const OFFLINE = unread('Left out, because of --offline.');
const offlineReader = { get: async () => OFFLINE, list: async () => OFFLINE, requests: () => 0 };

function connect({ offline, fetch, token }) {
  if (offline) return { github: offlineReader, sonar: offlineReader };
  return { github: createGithubReader({ fetch, token }), sonar: createSonarReader({ fetch }) };
}

/** Without a summary the log still knows which flights landed, and that their claims could not be checked. */
function landedFlights({ log, summary }) {
  if (summary.ok) return summary.data.results.filter(({ status }) => status === 'landed');
  const events = log.ok ? log.data.events : [];
  const ids = events.filter(({ event, status, flight }) => event === 'flight-done' && status === 'landed' && flight).map(({ flight }) => flight);
  return [...new Set(ids)].map((id) => ({ id }));
}

/** The ground stops, which are what the headline counts. */
async function examineHeld({ summary }, readers) {
  const stops = [];
  for (const group of summary.ok ? heldGroups(summary.data) : []) {
    const facts = await gatherHeld(group, readers);
    const id = `Ground stop, ${count(group.claims.length, 'flight')}`;
    stops.push({ id, links: baseLinkOf(group.claims[0]), checks: heldChecks(facts) });
  }
  return stops;
}

/** Checks one night. Everything is asked one after another, so a used-up limit stops the rest; the headline comes first. */
export async function examine(night, readers, now = Date.now) {
  const shift = night.summary.ok ? night.summary.data.shift : {};
  const span = spanOf(night);
  const stops = await examineHeld(night, readers);
  const flights = [];
  for (const flight of landedFlights(night)) {
    const claim = claimOf(flight, shift);
    const facts = await gatherFacts(claim, readers);
    flights.push({ id: claim.id, links: linksOf(claim), checks: checkRecord({ ...facts, span }) });
  }
  const requests = { github: readers.github.requests(), sonar: readers.sonar.requests() };
  const checkedAt = new Date(now()).toISOString();
  return buildReport({ runId: night.runId, repo: shift.repo, checkedAt, checks: checkLog(night), stops, flights, requests });
}

function printerFor({ json, markdown }) {
  if (json) return toJson;
  return markdown ? toMarkdown : toText;
}

/** Resolves to the exit code: 1 when something is contradicted, 2 when there was nothing to check. */
export async function main(argv, { env = process.env, fetch = globalThis.fetch, print = console.log, runsDir = 'runs', now = Date.now } = {}) {
  const wanted = parseArguments(argv);
  if (!wanted) {
    print(USAGE);
    return 2;
  }
  const { runId } = wanted;
  const night = runId === null ? longestNight(runsDir) : readNight(runsDir, runId);
  if (night === null && runId !== null) {
    print(`blackbox: there is no night ${runId} in ${runsDir}\n${USAGE}`);
    return 2;
  }
  if (night === null || (!night.log.ok && !night.summary.ok)) {
    print(`blackbox: there is no night to read in ${runsDir}`);
    return 2;
  }
  const token = (env.GH_TOKEN || env.GITHUB_TOKEN || '').trim();
  const report = await examine(night, connect({ offline: wanted.offline, fetch, token }), now);
  print(printerFor(wanted)(report));
  return isContradicted(report) ? 1 : 0;
}

if (import.meta.main ?? process.argv[1] === join(import.meta.dirname, 'index.mjs')) {
  process.exitCode = await main(process.argv.slice(2));
}
