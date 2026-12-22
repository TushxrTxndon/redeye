import { byCodeUnit } from '../src/order.mjs';
import { short } from './text.mjs';
import { unread } from './verdict.mjs';

// As in src/github.mjs, but the REST API writes them in lower case.
const RED = new Set(['failure', 'timed_out', 'startup_failure', 'action_required']);

export const isRed = (job) => RED.has(job?.conclusion);

/** The names of the red jobs, each once. */
export const redNames = (jobs) => [...new Set(jobs.filter(isRed).map(({ name }) => String(name)))].toSorted(byCodeUnit);

/** Whether all jobs were read and have finished, so that no other one can turn out red. */
export const isSettled = ({ data, complete }) => complete && data.every((job) => job?.status === 'completed');

/** The jobs of a commit. None at all proves nothing, so that counts as not read. */
export async function readJobs({ github, repo, sha }) {
  const jobs = await github.list(`/repos/${repo}/commits/${sha}/check-runs`, (answer) => answer?.check_runs);
  return jobs.ok && jobs.data.length === 0 ? unread(`GitHub shows no job on ${short(sha)}.`) : jobs;
}
