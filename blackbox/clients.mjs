import { read, unread } from './verdict.mjs';

const GITHUB = 'https://api.github.com';
const SONAR = 'https://sonarcloud.io';
const TIMEOUT_MS = 15_000;
const PAGE_SIZE = 100;
const MAX_PAGES = 10;
const HOURLY_LIMIT = 60; // for GitHub without a token
const HOURLY_LIMIT_WITH_TOKEN = 5000;

// The message of a failed fetch may quote a header, and one of them holds the token. So only its kind is told.
function failure(name, error) {
  if (error.name === 'TimeoutError') return `${name} did not answer in time.`;
  if (error instanceof SyntaxError) return `${name} sent an answer that is not JSON.`;
  return `${name} could not be reached.`;
}

const REFUSALS = {
  401: 'refused the token (401)',
  403: 'refused the request (403)',
  404: 'shows no such record: it does not exist or is not public (404)',
  429: 'refused the request, because there were too many (429)',
};
const refusal = (name, status) => `${name} ${REFUSALS[status] ?? `answered with status ${status}`}.`;

/** Sends GET requests only, and each of them once: a second question gets the first answer. */
function createReader({ name, host, headers, fetch, timeoutMs, before = () => null, after = () => {} }) {
  const answers = new Map();
  let requests = 0;

  async function ask(url, accept) {
    const blocked = before();
    if (blocked) return unread(blocked);
    requests += 1;
    try {
      // Redirects are not followed, so the token never leaves `host`.
      const options = { method: 'GET', headers: { ...headers, Accept: accept }, redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) };
      const response = await fetch(url, options);
      after(response);
      if (response.status !== 200) return unread(before() ?? refusal(name, response.status));
      return read(accept.endsWith('json') ? await response.json() : await response.text());
    } catch (error) {
      return unread(failure(name, error));
    }
  }

  function get(path, accept = 'application/json') {
    const key = `${accept} ${path}`;
    if (!answers.has(key)) answers.set(key, ask(`${host}${path}`, accept));
    return answers.get(key);
  }
  return { get, requests: () => requests };
}

/** Keeps count of what GitHub still allows, by its own headers where it sends them. */
function createBudget(limit, advice) {
  let left = limit;
  let resets = '';
  return {
    before: () => (left > 0 ? null : `GitHub's rate limit is used up${resets}.${advice}`),
    after({ status, headers }) {
      const remaining = headers.get('x-ratelimit-remaining');
      left = remaining === null ? left - 1 : Number(remaining);
      const refused = status === 429 || (status === 403 && headers.get('retry-after') !== null);
      if (refused) left = 0;
      const reset = Number(headers.get('x-ratelimit-reset'));
      if (reset > 0) resets = ` until ${new Date(reset * 1000).toISOString().slice(11, 16)} UTC`;
    },
  };
}

export function createGithubReader({ fetch, token, timeoutMs = TIMEOUT_MS }) {
  const headers = { 'User-Agent': 'redeye-blackbox', 'X-GitHub-Api-Version': '2022-11-28' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const budget = token ? createBudget(HOURLY_LIMIT_WITH_TOKEN, '') : createBudget(HOURLY_LIMIT, ' A token in GH_TOKEN allows more.');
  const { get, requests } = createReader({ name: 'GitHub', host: GITHUB, headers, fetch, timeoutMs, ...budget });

  /** All entries of a list, which `entriesOf` finds in a page. It is not `complete` when a later page could not be read. */
  async function list(path, entriesOf = (data) => data) {
    const items = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
      const answer = await get(`${path}?per_page=${PAGE_SIZE}&page=${page}`);
      if (!answer.ok) return page === 1 ? answer : read(items, false);
      const entries = entriesOf(answer.data);
      if (!Array.isArray(entries)) return unread('GitHub sent something that is not a list.');
      items.push(...entries);
      if (entries.length < PAGE_SIZE) return read(items);
    }
    return read(items, false);
  }

  return { get, list, requests };
}

/** Needs no token: a public project's gate can be read by anybody. */
export function createSonarReader({ fetch, timeoutMs = TIMEOUT_MS }) {
  const { get, requests } = createReader({ name: 'SonarQube', host: SONAR, headers: {}, fetch, timeoutMs });
  return { get: (path, params) => get(`${path}?${new URLSearchParams(params)}`), requests };
}
