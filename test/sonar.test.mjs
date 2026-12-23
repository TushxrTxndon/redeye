import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSonar } from '../src/sonar.mjs';

const reply = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers });

function setup(handler, options = {}) {
  const calls = [];
  const sleeps = [];
  let clock = 0;
  const sonar = createSonar({
    project: 'org_repo',
    token: 'secret',
    host: 'https://sonar.test',
    fetch: async (url, init) => {
      calls.push({ url: new URL(url), init });
      return handler(new URL(url), calls.length);
    },
    sleep: async (ms) => {
      sleeps.push(ms);
      clock += ms;
    },
    now: () => clock,
    ...options,
  });
  return { sonar, calls, sleeps };
}

const analysed = (sha, projectStatus) => (url) =>
  url.pathname.endsWith('/list')
    ? reply({ pullRequests: [{ key: '7', commit: { sha } }] })
    : reply({ projectStatus });

test('gate is pending unless the exact commit was analysed', async () => {
  for (const [pullRequest, sha] of [[7, 'new'], [8, 'old'], [7, 'ol'], [7, undefined]]) {
    const { sonar, calls } = setup(analysed('old', { status: 'OK' }));
    assert.deepEqual(await sonar.gate({ pullRequest, sha }), { state: 'pending' });
    assert.equal(calls.length, 1);
  }
});

test('gate maps status and keeps only failed conditions', async () => {
  for (const [status, state] of [['OK', 'passed'], ['ERROR', 'failed'], ['NONE', 'none'], ['WARN', 'none']]) {
    const conditions = [
      { status: 'OK', metricKey: 'a' },
      { status: 'ERROR', metricKey: 'new_coverage', actualValue: '50', errorThreshold: '80', comparator: 'LT' },
    ];
    const { sonar, calls } = setup(analysed('abc', { status, conditions }));
    assert.deepEqual(await sonar.gate({ pullRequest: 7, sha: 'abc' }), {
      state,
      conditions: [{ metric: 'new_coverage', actual: '50', threshold: '80', comparator: 'LT' }],
    });
    assert.equal(calls[0].url.search, '?project=org_repo');
    assert.equal(calls[1].url.search, '?projectKey=org_repo&pullRequest=7');
  }
});

test('waitForGate polls until the analysis arrives', async () => {
  const seen = [];
  const { sonar, sleeps } = setup((url, n) => analysed(n < 3 ? 'old' : 'abc', { status: 'OK' })(url));
  const result = await sonar.waitForGate({ pullRequest: 7, sha: 'abc', onPoll: (r) => seen.push(r.state) });
  assert.equal(result.state, 'passed');
  assert.deepEqual(seen, ['pending', 'pending', 'passed']);
  assert.deepEqual(sleeps, [15000, 15000]);
});

test('waitForGate times out without passing', async () => {
  const { sonar, sleeps } = setup(analysed('old', { status: 'OK' }));
  const result = await sonar.waitForGate({ pullRequest: 7, sha: 'abc', timeoutMs: 25, everyMs: 10 });
  assert.deepEqual(result, { state: 'timeout', conditions: [] });
  assert.deepEqual(sleeps, [10, 10, 5]);
});

test('findings reads every page, strips the project and sorts', async () => {
  const issue = (file, line) => ({ rule: 'r', severity: 'MAJOR', message: 'm', component: `org_repo:${file}`, line });
  const pages = [[issue('src/b.js', 2), issue('src/a.js', 9)], [issue('src/a.js', 3), issue('src/a.js')]];
  const { sonar, calls } = setup((url) =>
    reply({ issues: pages[url.searchParams.get('p') - 1], paging: { total: 102 } }),
  );
  const found = await sonar.findings({ pullRequest: 7 });
  assert.deepEqual(found.map((f) => [f.path, f.line]), [
    ['src/a.js', null],
    ['src/a.js', 3],
    ['src/a.js', 9],
    ['src/b.js', 2],
  ]);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].url.search, '?componentKeys=org_repo&pullRequest=7&resolved=false&ps=100&p=2');
});

/** Answers for a PR whose analysed commits are read off `commits`, the last one for good. */
function analysisOf(commits, { status = 'ERROR', issues = [] } = {}) {
  const left = [...commits];
  const conditions = [{ status: 'ERROR', metricKey: 'new_coverage', actualValue: '0.0', errorThreshold: '80', comparator: 'LT' }];
  return (url) => {
    if (url.pathname.endsWith('/search')) return reply({ issues });
    if (url.pathname.endsWith('/project_status')) return reply({ projectStatus: { status, conditions: status === 'OK' ? [] : conditions } });
    const sha = left.length > 1 ? left.shift() : left[0];
    return reply({ pullRequests: sha ? [{ key: '7', commit: { sha } }] : [] });
  };
}

const ISSUE = { rule: 'S1', severity: 'MAJOR', message: 'm', component: 'org_repo:src/a.js', line: 3 };
const FOUND = { rule: 'S1', severity: 'MAJOR', message: 'm', path: 'src/a.js', line: 3 };
const PENDING = { state: 'pending', conditions: [], findings: [] };
const pathsOf = (calls) => calls.map(({ url }) => url.pathname.split('/').at(-1));

test('diagnose gives the verdict and the findings of one commit, and checks that commit again at the end', async () => {
  const { sonar, calls } = setup(analysisOf(['abc'], { issues: [ISSUE] }));
  assert.deepEqual(await sonar.diagnose({ pullRequest: 7, sha: 'abc' }), {
    state: 'failed',
    conditions: [{ metric: 'new_coverage', actual: '0.0', threshold: '80', comparator: 'LT' }],
    findings: [FOUND],
  });
  assert.deepEqual(pathsOf(calls), ['list', 'project_status', 'search', 'list']);
});

test('diagnose keeps the findings of a gate that did not fail', async () => {
  for (const [status, state] of [['OK', 'passed'], ['NONE', 'none']]) {
    const { sonar } = setup(analysisOf(['abc'], { status, issues: [ISSUE] }));
    const found = await sonar.diagnose({ pullRequest: 7, sha: 'abc' });
    assert.deepEqual([found.state, found.findings], [state, [FOUND]]);
  }
});

test('diagnose is pending for a commit that was not analysed, and does not pass on old findings', async () => {
  for (const [analysedSha, sha] of [['old', 'abc'], [undefined, 'abc'], ['old', undefined]]) {
    const { sonar, calls } = setup(analysisOf([analysedSha], { issues: [ISSUE] }));
    assert.deepEqual(await sonar.diagnose({ pullRequest: 7, sha }), PENDING);
    assert.deepEqual(pathsOf(calls), ['list']);
  }
});

test('diagnose is pending when the analysis changes or goes away during the read', async () => {
  for (const later of ['new', undefined]) {
    const { sonar } = setup(analysisOf(['abc', later], { issues: [ISSUE] }));
    assert.deepEqual(await sonar.diagnose({ pullRequest: 7, sha: 'abc' }), PENDING);
  }
});

test('waitForGate gives the verdict together with the findings of that commit', async () => {
  const { sonar } = setup(analysisOf(['old', 'abc'], { issues: [ISSUE] }));
  const { state, findings } = await sonar.waitForGate({ pullRequest: 7, sha: 'abc' });
  assert.deepEqual([state, findings], ['failed', [FOUND]]);
});

test('waitForGate takes no verdict from an analysis that is replaced during the read', async () => {
  for (const status of ['OK', 'ERROR']) {
    const seen = [];
    const { sonar } = setup(analysisOf(['abc', 'new'], { status, issues: [ISSUE] }));
    const result = await sonar.waitForGate({ pullRequest: 7, sha: 'abc', timeoutMs: 10, everyMs: 10, onPoll: (r) => seen.push(r) });
    assert.deepEqual(result, { state: 'timeout', conditions: [] });
    assert.deepEqual(seen, [PENDING, PENDING]);
  }
});

test('diagnose does not take a failed request for a verdict', async () => {
  const { sonar } = setup((url) => (url.pathname.endsWith('/search') ? reply({}, 403) : analysisOf(['abc'])(url)));
  await assert.rejects(sonar.diagnose({ pullRequest: 7, sha: 'abc' }), /403/);
});

const OF_AUTHOR = { pullRequest: 41, sha: 'abc' };
/** `measure` answers what is asked about the share, once the analysis of `commits`, one after the other, was looked up. */
const sharing = (measure, commits = ['abc']) => {
  const left = [...commits];
  return (url) => {
    if (!url.pathname.endsWith('/list')) return measure();
    return reply({ pullRequests: [{ key: '41', commit: { sha: left.length > 1 ? left.shift() : left[0] } }] });
  };
};
const measured = (...measures) => sharing(() => reply({ component: { key: 'org_repo', measures } }));

test('coverage reads the share of a pull request from each place where SonarQube puts it', async () => {
  const metric = 'new_coverage';
  for (const measure of [{ metric, period: { index: 1, value: '42.9' } }, { metric, periods: [{ index: 1, value: '42.9' }] }, { metric, value: '42.9' }]) {
    const { sonar, calls } = setup(measured(measure));
    assert.equal(await sonar.coverage(OF_AUTHOR), 42.9);
    assert.deepEqual(pathsOf(calls), ['list', 'component', 'list']);
    assert.equal(calls[1].url.pathname, '/api/measures/component');
    assert.equal(calls[1].url.search, '?component=org_repo&pullRequest=41&metricKeys=new_coverage');
  }
  assert.equal(await setup(measured({ metric, period: { value: '0.0' } })).sonar.coverage(OF_AUTHOR), 0);
});

test('coverage of another commit is not known, also when the analysis changes during the read', async () => {
  const share = () => reply({ component: { measures: [{ metric: 'new_coverage', value: '42.9' }] } });
  for (const [commits, asked] of [[['old'], ['list']], [['abc', 'new'], ['list', 'component', 'list']]]) {
    const { sonar, calls } = setup(sharing(share, commits));
    assert.equal(await sonar.coverage(OF_AUTHOR), null);
    assert.deepEqual(pathsOf(calls), asked);
  }
  assert.equal(await setup(sharing(share)).sonar.coverage({ pullRequest: 41 }), null, 'without a commit');
});

test('coverage is null when SonarQube has no share, no such pull request or no answer', async () => {
  const answers = [
    measured(), measured({ metric: 'new_coverage' }), measured({ value: '' }),
    ...[
      () => reply(null), () => reply({}, 404), () => reply({}, 503), () => new Response('<html>'), () => { throw new Error('connect ETIMEDOUT'); },
    ].flatMap((answer) => [answer, sharing(answer)]),
  ];
  for (const answer of answers) assert.equal(await setup(answer).sonar.coverage(OF_AUTHOR), null);
});

test('the token goes as a Bearer header only when there is one, and redirects are not followed', async () => {
  const withToken = setup(analysed('old'));
  await withToken.sonar.gate({ pullRequest: 7, sha: 'abc' });
  assert.equal(withToken.calls[0].url.origin, 'https://sonar.test');
  assert.deepEqual(withToken.calls[0].init, { headers: { Authorization: 'Bearer secret' }, redirect: 'manual' });

  const without = setup(analysed('old'), { token: undefined });
  await without.sonar.gate({ pullRequest: 7, sha: 'abc' });
  assert.deepEqual(without.calls[0].init.headers, {});
});

test('429 and 5xx are retried with growing waits, honouring Retry-After', async () => {
  const { sonar, sleeps } = setup((url, n) => {
    if (n === 1) return reply({}, 429, { 'retry-after': '30' });
    if (n === 2) return reply({}, 503);
    return reply({ issues: [] });
  });
  assert.deepEqual(await sonar.findings({ pullRequest: 7 }), []);
  assert.deepEqual(sleeps, [30000, 2000]);
});

test('retries stop after four', async () => {
  const { sonar, calls, sleeps } = setup(() => reply({}, 500));
  await assert.rejects(sonar.findings({ pullRequest: 7 }), /500/);
  assert.equal(calls.length, 5);
  assert.deepEqual(sleeps, [1000, 2000, 4000, 8000]);
});

test('other errors are not retried and leak neither token nor body', async () => {
  for (const status of [302, 401, 404]) {
    const { sonar, calls } = setup(() => reply({ detail: 'private-body' }, status));
    await assert.rejects(sonar.findings({ pullRequest: 7 }), (error) => {
      assert.ok(error.message.includes(String(status)));
      assert.ok(error.message.includes('/api/issues/search'));
      assert.doesNotMatch(error.message, /secret|private-body/);
      return true;
    });
    assert.equal(calls.length, 1);
  }
});
