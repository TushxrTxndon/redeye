import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { readJson } from '../src/files.mjs';
import { readEvents } from '../src/log.mjs';
import { byCodeUnit } from '../src/order.mjs';
import { pathsOf } from './folder.mjs';
import { readGithub } from './github.mjs';
import { git } from './sample.mjs';

const FIXES = 'refs/heads/redeye/';

/** One line per change of a task in Omega's journal. Its `round` tells a second pass through a step from a repeated one. */
function readJournal(state, runId, flight) {
  const path = join(state, 'shifts', String(runId), 'flights', String(flight?.id), 'journal.jsonl');
  if (!existsSync(path)) return [];
  return readEvents(path).filter(({ input }) => input?.nodeId)
    .map(({ status, input }) => ({ step: input.nodeId, round: input.superstep, status }));
}

async function countCommits(origin, flight) {
  if (!flight) return 0;
  const branches = await git([`--git-dir=${origin}`, 'for-each-ref', '--format=%(refname)', FIXES]);
  const counts = await Promise.all(branches.split('\n').filter(Boolean).map((branch) =>
    git([`--git-dir=${origin}`, 'rev-list', '--count', `${flight.sha}..${branch}`])));
  return counts.reduce((sum, count) => sum + Number(count), 0);
}

/** What a flight has left on disk so far, read the same way at the moment of a kill and at the end. */
export async function readRecord(root) {
  const { state, runs, origin } = pathsOf(root);
  const { shift, flights } = readJson(join(state, 'shift.json'), { shift: null, flights: [] });
  const entry = flights[0];
  const isLog = (name) => name.endsWith('.jsonl') && !name.endsWith('-trace.jsonl') && !name.endsWith('-watchman.jsonl');
  const logs = existsSync(runs) ? readdirSync(runs).filter(isLog).sort(byCodeUnit) : [];
  const { prs, comments } = readGithub(root);
  return {
    runId: shift?.runId ?? null,
    restarts: shift?.restarts ?? 0,
    shifts: logs.length,
    status: entry?.result?.status ?? null,
    events: logs.flatMap((name) => readEvents(join(runs, name))),
    journal: readJournal(state, shift?.runId, entry?.flight),
    fixes: prs.filter(({ headRefName }) => headRefName.startsWith('redeye/')).length,
    comments: comments.filter(({ pr }) => pr === entry?.flight.number).length,
    commits: await countCommits(origin, entry?.flight),
  };
}

/** The steps in the order they were first started: how often each called outside, and whether it started Tirion as a worker. */
export function learnSteps(events, calls) {
  const steps = new Map();
  let open = null;
  for (const { agent, event, session } of events) {
    if (event === 'step-start') {
      open = agent;
      if (!steps.has(agent)) steps.set(agent, { step: agent, tirion: false, calls: calls.filter(({ step }) => step === agent).length });
    }
    if (event === 'step-done') open = null;
    if (event === 'start' && session && open) steps.get(open).tirion = true;
  }
  return [...steps.values()];
}

export const readCalls = (root) => (existsSync(pathsOf(root).calls) ? readEvents(pathsOf(root).calls) : []);

/** The note a process writes when it ends by itself, or null for one that was killed. */
export const readEnd = (root, pid) => readJson(pathsOf(root).end(pid), null);
