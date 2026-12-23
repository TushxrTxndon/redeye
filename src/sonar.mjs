import { setTimeout as delay } from 'node:timers/promises';

const RETRIES = 4;
const PAGE_SIZE = 100;
const MAX_PAGES = 100; // issues/search refuses to page past 10,000 results
const STATES = { OK: 'passed', ERROR: 'failed' };

function retryAfterMs(header, now) {
  if (!header) return 0;
  const seconds = Number(header);
  const ms = Number.isNaN(seconds) ? Date.parse(header) - now : seconds * 1000;
  return ms > 0 ? ms : 0;
}

const failedConditions = (conditions = []) =>
  conditions
    .filter((c) => c.status === 'ERROR')
    .map((c) => ({ metric: c.metricKey, actual: c.actualValue, threshold: c.errorThreshold, comparator: c.comparator }));

/** The share in the answer about one measure, or null. SonarQube has put it in three places over the years, and as text. */
function shareIn(body) {
  const measure = body?.component?.measures?.[0];
  const values = [measure?.period?.value, measure?.periods?.[0]?.value, measure?.value];
  return values.map((value) => Number.parseFloat(value)).find(Number.isFinite) ?? null;
}

const byPathThenLine = (a, b) => a.path.localeCompare(b.path) || (a.line ?? 0) - (b.line ?? 0);

export function createSonar({
  project,
  token,
  host = 'https://sonarcloud.io',
  fetch = globalThis.fetch,
  sleep = delay,
  now = Date.now,
}) {
  const base = host.endsWith('/') ? host : `${host}/`;
  const prefix = `${project}:`;

  async function get(path, params) {
    const url = new URL(path, base);
    url.search = new URLSearchParams(params);
    // Redirects are not followed, so the token never leaves `host`.
    const options = { headers: token ? { Authorization: `Bearer ${token}` } : {}, redirect: 'manual' };
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(url.href, options);
      if (res.ok) return res.json();
      const retryable = res.status === 429 || res.status >= 500;
      if (!retryable || attempt === RETRIES) {
        throw new Error(`SonarQube request failed with status ${res.status}: ${url.pathname}`);
      }
      await sleep(Math.max(1000 * 2 ** attempt, retryAfterMs(res.headers.get('retry-after'), now())));
    }
  }

  async function isAnalysed({ pullRequest, sha }) {
    const { pullRequests = [] } = await get('api/project_pull_requests/list', { project });
    const analysis = pullRequests.find((p) => String(p.key) === String(pullRequest));
    return Boolean(sha) && analysis?.commit?.sha === sha;
  }

  async function gate({ pullRequest, sha }) {
    if (!await isAnalysed({ pullRequest, sha })) return { state: 'pending' };
    const { projectStatus } = await get('api/qualitygates/project_status', { projectKey: project, pullRequest });
    return {
      state: STATES[projectStatus?.status] ?? 'none',
      conditions: failedConditions(projectStatus?.conditions),
    };
  }

  /** Waits for the verdict on one commit. It comes with the findings of that commit, as `diagnose` gives them. */
  async function waitForGate({ pullRequest, sha, timeoutMs = 900_000, everyMs = 15_000, onPoll }) {
    const deadline = now() + timeoutMs;
    for (;;) {
      const result = await diagnose({ pullRequest, sha });
      onPoll?.(result);
      if (result.state !== 'pending') return result;
      const left = deadline - now();
      if (left <= 0) return { state: 'timeout', conditions: [] };
      await sleep(Math.min(everyMs, left));
    }
  }

  async function findings({ pullRequest }) {
    const found = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
      const body = await get('api/issues/search', {
        componentKeys: project,
        pullRequest,
        resolved: false,
        ps: PAGE_SIZE,
        p: page,
      });
      const issues = body.issues ?? [];
      found.push(
        ...issues.map(({ rule, severity, message, component, line }) => ({
          rule,
          severity,
          message,
          path: component.startsWith(prefix) ? component.slice(prefix.length) : component,
          line: line ?? null,
        })),
      );
      const total = body.paging?.total ?? body.total ?? 0;
      if (issues.length === 0 || page * PAGE_SIZE >= total) break;
    }
    return found.sort(byPathThenLine);
  }

  /** The verdict on one commit with its findings. The API gives findings per PR, so they may belong to another commit. */
  async function diagnose({ pullRequest, sha }) {
    const pending = { state: 'pending', conditions: [], findings: [] };
    const verdict = await gate({ pullRequest, sha });
    if (verdict.state === 'pending') return pending;
    const found = await findings({ pullRequest });
    // A new analysis may have arrived while we read.
    return await isAnalysed({ pullRequest, sha }) ? { ...verdict, findings: found } : pending;
  }

  /**
   * The tested share of the new lines of a pull request at the commit `sha` in percent, or null, also when another commit was
   * analysed. It only explains a verdict, so no failure gets out.
   */
  async function coverage({ pullRequest, sha }) {
    try {
      if (!await isAnalysed({ pullRequest, sha })) return null;
      const share = shareIn(await get('api/measures/component', { component: project, pullRequest, metricKeys: 'new_coverage' }));
      // A new analysis may have arrived while we read.
      return await isAnalysed({ pullRequest, sha }) ? share : null;
    } catch {
      return null;
    }
  }

  return { gate, waitForGate, findings, diagnose, coverage };
}
