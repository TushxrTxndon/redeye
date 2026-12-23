import { createGithubReader } from '../blackbox/clients.mjs';
import { isDecided } from './judge.mjs';

/** Of the 60 that GitHub allows in an hour without a key. */
const MAX_REQUESTS = 40;
const PAGE_SIZE = 100;
/** How many of the newest commits of a base branch are tried when the right one was never tested. */
const TRIED_COMMITS = 5;
const SHA = /^[0-9a-f]{40}$/;
const MOVED = new Set([301, 302, 307, 308]);

/** Something that could not be read. Its message is written for the person at the terminal. */
export class Unread extends Error {}

/** Counts the requests and refuses one more before GitHub has to. */
function createMeter(fetch, maxRequests) {
  let used = 0;
  let running = 0;
  let left = Infinity;
  let refused = false;
  let moved = false;
  let reset = 'Try again later.';

  function note({ status, headers }) {
    const remaining = headers.get('x-ratelimit-remaining');
    // The answers can arrive in another order than GitHub counted them.
    if (remaining !== null) left = Math.min(left, Number(remaining));
    if (status === 429 || (status === 403 && headers.get('retry-after') !== null)) left = 0;
    if (MOVED.has(status)) moved = true;
    const at = Number(headers.get('x-ratelimit-reset'));
    if (at > 0) reset = `GitHub starts a new count at ${new Date(at * 1000).toISOString().slice(11, 16)} UTC.`;
  }

  return {
    async fetch(url, options) {
      if (used >= maxRequests || left - running < 1) {
        refused = true;
        throw new Error('no request left');
      }
      used += 1;
      running += 1;
      try {
        const response = await fetch(url, options);
        note(response);
        return response;
      } finally {
        running -= 1;
      }
    },
    isSpent: () => refused || used >= maxRequests || left < 1,
    hasMoved: () => moved,
    limit: () => (used >= maxRequests
      ? `Stopped after ${maxRequests} requests, the most that one run sends. ${reset}`
      : `GitHub allows no more requests for now. ${reset}`),
  };
}

const STATES = new Map([['success', 'success'], ['failure', 'failure'], ['error', 'failure']]);

// GitHub keeps two kinds of checks: the jobs of apps such as Actions, and the older commit statuses.
const KINDS = {
  job: {
    path: 'check-runs',
    entriesOf: (answer) => answer?.check_runs,
    toCheck: ({ name, status, conclusion }) => ({ kind: 'job', name: String(name), conclusion: status === 'completed' ? conclusion : null }),
  },
  status: {
    path: 'status',
    entriesOf: (answer) => answer?.statuses,
    toCheck: ({ context, state }) => ({ kind: 'status', name: String(context), conclusion: STATES.get(state) ?? null }),
  },
};

function shaOf(commit) {
  if (!SHA.test(commit?.sha)) throw new Unread('GitHub sent an answer without a commit.');
  return commit.sha;
}

/** Reads one public repository. Each function sends its requests one after another, and none twice. */
export function createRepository({ fetch, token, owner, name, maxRequests = MAX_REQUESTS }) {
  const meter = createMeter(fetch, maxRequests);
  const github = createGithubReader({ fetch: meter.fetch, token });
  const root = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;

  function whyNot({ why }) {
    if (meter.hasMoved()) return 'It has moved to another name. Use the new one.';
    if (meter.isSpent()) return meter.limit();
    return why ?? 'GitHub did not send the whole list.';
  }

  function need(answer) {
    if (answer.ok && answer.complete) return answer.data;
    throw new Unread(whyNot(answer));
  }

  const get = async (path) => need(await github.get(`${root}${path}`));

  async function getList(path) {
    const items = await get(path);
    if (!Array.isArray(items)) throw new Unread('GitHub sent something that is not a list.');
    return items;
  }

  /** The newest open pull requests. `isAll` is false when there may be more of them. */
  async function openPulls() {
    const pulls = await getList(`/pulls?state=open&sort=created&direction=desc&per_page=${PAGE_SIZE}`);
    return { pulls, isAll: pulls.length < PAGE_SIZE };
  }

  async function checksOf(commit, kinds = Object.keys(KINDS)) {
    const sha = shaOf(commit);
    const checks = [];
    for (const kind of kinds) {
      const { path, entriesOf, toCheck } = KINDS[kind];
      const entries = need(await github.list(`${root}/commits/${sha}/${path}`, entriesOf));
      checks.push(...entries.map((entry) => toCheck(entry)));
    }
    return checks;
  }

  async function newestTested(branch, kinds) {
    const commits = await getList(`/commits?sha=${encodeURIComponent(branch)}&per_page=${TRIED_COMMITS}`);
    for (const commit of commits) {
      const checks = await checksOf(commit, kinds);
      if (checks.some(isDecided)) return checks;
    }
    return [];
  }

  /**
   * The checks to compare a pull request with: those of the commit where it left its base branch, as in eval/label.mjs.
   * `isStandIn` says that this one was never tested, so that they come from the newest tested commit of the branch.
   */
  async function baseOf({ head, base }, kinds) {
    const { merge_base_commit: start } = await get(`/compare/${encodeURIComponent(base.ref)}...${shaOf(head)}?per_page=1`);
    if (shaOf(start) === head.sha) return { isSame: true, checks: [] };
    const checks = await checksOf(start, kinds);
    if (checks.some(isDecided)) return { checks };
    const newest = await newestTested(base.ref, kinds);
    return { checks: newest, isStandIn: newest.length > 0 };
  }

  return { openPulls, pull: (number) => get(`/pulls/${number}`), checksOf, baseOf, isSpent: meter.isSpent, limit: meter.limit };
}
