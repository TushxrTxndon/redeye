import { groundStops, newestOf } from '../src/decisions.mjs';
import { oneLine } from '../src/orders.mjs';
import { createScrub } from '../src/scrub.mjs';
import { isRed, isSettled, readJobs, redNames } from './jobs.mjs';
import { asker, claimOf } from './record.mjs';
import { count, few, short } from './text.mjs';
import { check } from './verdict.mjs';

const MAX_CAUSE = 500; // src/github.mjs keeps no more of a note than that
const MASK = '***'; // what src/scrub.mjs puts in the place of a secret
const scrub = createScrub();

/** 'red', 'green', or 'unknown' when no finished job has this name. */
function stateOf(name, { data, complete }) {
  const own = data.filter((job) => job?.name === name);
  if (own.some(isRed)) return 'red';
  return own.length > 0 && isSettled({ data: own, complete }) ? 'green' : 'unknown';
}

function baseRed({ stop, baseRuns }) {
  const end = check('base-red', `The base is red on the same ${stop.noun}s, without the held pull requests`);
  if (stop.noun === 'test') return end.notChecked('Redeye ran these tests itself. GitHub shows jobs, not tests.');
  if (stop.names.length === 0) return end.notChecked('The summary names no check.');
  const known = baseRuns.filter(({ runs }) => runs.ok);
  const having = (state) => known.flatMap(({ sha, runs }) =>
    stop.names.filter((name) => stateOf(name, runs) === state).map((name) => `${name} on ${short(sha)}`));
  const [green, unknown] = [having('green'), having('unknown')];
  if (green.length > 0) return end.contradicted(`Not red: ${few(green)}.`);
  const missing = baseRuns.find(({ runs }) => !runs.ok);
  if (missing) return end.notChecked(`${known.length} of ${count(baseRuns.length, 'base commit')} read. ${missing.runs.why}`);
  if (unknown.length > 0) return end.notChecked(`GitHub shows no finished job for ${few(unknown)}.`);
  return end.confirmed(`Red: ${few(having('red'))}.`);
}

/** Whether a note begins with the cause. It is cut and scrubbed first, as the cause was before it was saved. */
const says = (cause) => (note) => {
  const [first] = String(note?.message ?? '').trim().split(/[\r\n]/);
  return note?.annotation_level === 'failure' && scrub(oneLine(first, MAX_CAUSE)) === cause;
};

function baseCause({ stop, notes }) {
  const end = check('base-cause', 'GitHub gives the cause that the report quotes');
  if (!stop.cause) return end.notChecked('The summary quotes no cause.');
  const cause = oneLine(stop.cause, MAX_CAUSE);
  const known = notes.filter((entry) => entry.notes.ok);
  const source = known.find((entry) => entry.notes.data.some(says(cause)));
  if (source) return end.confirmed(`${source.name} says: ${cause}`);
  if (notes.length === 0) return end.notChecked('No red job of the base could be asked for its notes.');
  const whole = known.length === notes.length && known.every((entry) => entry.notes.complete);
  if (!whole) {
    const why = notes.find((entry) => !entry.notes.ok)?.notes.why ?? 'Not all notes could be read.';
    return end.notChecked(`The notes of ${known.length} of ${count(notes.length, 'red job')} read. ${why}`);
  }
  if (cause.includes(MASK)) return end.notChecked('A part of the cause was hidden in the summary, so it cannot be compared.');
  return end.contradicted(`The notes of ${count(notes.length, 'red job')} do not say: ${cause}`);
}

/** `own` are the red jobs that the base does not have; `why` tells what is missing for a verdict. */
function judgeHead({ number, runs, base }, baseRuns) {
  if (!runs.ok) return { number, own: [], why: runs.why };
  const compared = baseRuns.find(({ sha }) => sha === base)?.runs;
  if (!compared?.ok) return { number, own: [], why: compared?.why ?? 'Its base is not known.' };
  const known = new Set(redNames(compared.data));
  const own = redNames(runs.data).filter((name) => !known.has(name));
  if (own.length > 0 && !isSettled(compared)) return { number, own: [], why: 'Not all jobs of the base are finished and read.' };
  return { number, own, why: isSettled(runs) ? null : `Not all jobs of PR ${number} are finished and read.` };
}

function heldInnocent({ baseRuns, headRuns }) {
  const end = check('held-innocent', 'No held pull request has a red job that the base does not have');
  const heads = headRuns.map((head) => judgeHead(head, baseRuns));
  const guilty = heads.filter(({ own }) => own.length > 0);
  if (guilty.length > 0) {
    return end.contradicted(`${few(guilty.map(({ number, own }) => `PR ${number} is also red on ${few(own)}`))}.`);
  }
  const open = heads.find(({ why }) => why !== null);
  const known = headRuns.filter(({ runs }) => runs.ok).length;
  if (open || known === 0) return end.notChecked(`${known} of ${count(headRuns.length, 'held pull request')} read. ${open?.why ?? ''}`.trim());
  return end.confirmed(`${count(known, 'pull request')} read. Every red job of theirs is red on the base too.`);
}

/**
 * Checks one ground stop of src/decisions.mjs. Everything that was asked is `read` or `unread`:
 * `baseRuns` are `{ sha, runs }`, `notes` are `{ name, notes }` of the red jobs, `headRuns` are `{ number, base, runs }`.
 */
export const heldChecks = (facts) => [baseRed, baseCause, heldInnocent].map((run) => run(facts));

/** The ground stops of a night, each with the claims of the flights it holds. */
export function heldGroups({ shift, results }) {
  const held = newestOf(results).filter(({ status }) => status === 'holding');
  return groundStops(held).map((stop) => ({
    stop, claims: held.filter(({ number }) => stop.flights.includes(number)).map((flight) => claimOf(flight, shift)),
  }));
}

/** The notes of the red jobs that hold the flights. All bases of a stop gave the same ones, so one base is enough. */
async function readNotes({ stop, baseRuns, repo, github }) {
  const base = baseRuns.find(({ runs }) => runs.ok);
  if (!stop.cause || !base) return [];
  const jobs = base.runs.data.filter((job) => isRed(job) && stop.names.includes(job.name) && Number.isSafeInteger(job.id));
  const notes = [];
  for (const { id, name } of jobs) notes.push({ name, notes: await github.list(`/repos/${repo}/check-runs/${id}/annotations`) });
  return notes;
}

/** Asks for each base once, for its notes once per red job, and for each head once. */
export async function gatherHeld({ stop, claims }, { github }) {
  const jobsOf = (claim, commit) => asker(claim)(['repo', commit], () => readJobs({ github, repo: claim.repo, sha: claim[commit] }));
  const baseRuns = [];
  for (const claim of new Map(claims.map((entry) => [entry.base, entry])).values()) {
    baseRuns.push({ sha: claim.base, runs: await jobsOf(claim, 'base') });
  }
  const notes = await readNotes({ stop, baseRuns, repo: claims[0].repo, github });
  const headRuns = [];
  for (const claim of claims) headRuns.push({ number: claim.number, base: claim.base, runs: await jobsOf(claim, 'sha') });
  return { stop, baseRuns, notes, headRuns };
}
