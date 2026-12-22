import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createGithubReader, createSonarReader } from '../blackbox/clients.mjs';

/** Answers with the planned replies one by one; the last one repeats. */
function planned(...replies) {
  const asked = [];
  const fetch = async (url) => {
    asked.push(url);
    const { status = 200, body = {}, headers = {} } = replies[Math.min(asked.length, replies.length) - 1];
    return new Response(JSON.stringify(body), { status, headers });
  };
  return { fetch, asked };
}

test('asking stops when GitHub says the limit is used up', async () => {
  const headers = { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1798000000' };
  for (const first of [{ headers }, { status: 403, headers }, { status: 429 }, { status: 403, headers: { 'retry-after': '60' } }]) {
    const { fetch, asked } = planned(first);
    const github = createGithubReader({ fetch });
    const one = await github.get('/a');
    assert.equal(one.ok, (first.status ?? 200) === 200);
    const two = await github.get('/b');
    assert.equal(two.ok, false);
    assert.match(two.why, /rate limit is used up/);
    assert.deepEqual([asked.length, github.requests()], [1, 1]);
  }
});

test('without a word from GitHub no more than 60 requests are sent', async () => {
  const { fetch, asked } = planned({});
  const github = createGithubReader({ fetch });
  for (let i = 0; i < 70; i++) await github.get(`/${i}`);
  assert.equal(asked.length, 60);
});

test('an ordinary refusal does not stop the other questions', async () => {
  const { fetch } = planned({ status: 403, headers: { 'x-ratelimit-remaining': '9' } }, { body: { fine: true } });
  const github = createGithubReader({ fetch });
  assert.match((await github.get('/a')).why, /403/);
  assert.deepEqual((await github.get('/b')).data, { fine: true });
});

test('the same question is asked once, even at the same time', async () => {
  const { fetch, asked } = planned({ body: { n: 1 } });
  const sonar = createSonarReader({ fetch });
  const [a, b] = await Promise.all([sonar.get('/api/x', { p: 'a b' }), sonar.get('/api/x', { p: 'a b' })]);
  assert.equal(a, b);
  assert.deepEqual(asked, ['https://sonarcloud.io/api/x?p=a+b']);
});

test('a list is read page by page, and is not complete when a page is missing', async () => {
  const full = { body: Array.from({ length: 100 }, (_, i) => i) };
  const whole = await createGithubReader(planned(full, { body: [100] })).list('/x');
  assert.deepEqual([whole.data.length, whole.complete], [101, true]);
  const part = await createGithubReader(planned(full, { status: 500 })).list('/x');
  assert.deepEqual([part.data.length, part.complete], [100, false]);
  const endless = await createGithubReader(planned(full)).list('/x');
  assert.deepEqual([endless.data.length, endless.complete], [1000, false]);
});

test('an answer that takes too long is given up', async () => {
  const fetch = (url, { signal }) => new Promise((resolve, reject) => {
    // Keeps the process alive, which the signal alone does not.
    const timer = setTimeout(resolve, 10_000);
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(signal.reason);
    });
  });
  assert.match((await createGithubReader({ fetch, timeoutMs: 20 }).get('/a')).why, /in time/);
});

test('a broken answer and a failure that quotes the token are told without their text', async () => {
  const page = async () => new Response('<html>');
  assert.match((await createGithubReader({ fetch: page }).get('/a')).why, /not JSON/);
  const quoting = async (url, { headers }) => { throw new TypeError(`invalid header ${headers.Authorization}`); };
  const { why } = await createGithubReader({ fetch: quoting, token: 'private' }).get('/a');
  assert.ok(!why.includes('private'));
});
