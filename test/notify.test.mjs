import assert from 'node:assert/strict';
import { test } from 'node:test';
import { morningMessage, postMorning } from '../src/notify.mjs';

// Invented: no such webhook exists.
const WEBHOOK = 'https://discord.com/api/webhooks/123/not-a-real_one';
const PR = 'https://github.com/o/r/pull/';
const same = (value) => value;

/** Answers with each status in turn and notes what was sent. */
function discord(...answers) {
  const calls = [];
  const sleeps = [];
  const fetch = async (url, options) => {
    calls.push({ url, options, body: JSON.parse(options.body) });
    const answer = answers[calls.length - 1];
    if (answer instanceof Error) throw answer;
    const [status, headers] = [answer].flat();
    return new Response(status === 204 ? null : 'private-body', { status, headers });
  };
  return { calls, sleeps, fetch, sleep: async (ms) => { sleeps.push(ms); } };
}

const post = (world, options) => postMorning({ webhook: WEBHOOK, message: 'Hello', ...world, ...options });

const stop = (changes) => ({ cause: 'Python 3.8 was not found.', noun: 'check', names: ['build'], flights: [7, 8], bases: ['abc'], ...changes });
const action = (number, changes) => ({ label: 'Review', number, line: `Title ${number}`, url: `${PR}${number}`, ...changes });
const make = (changes) => morningMessage({ headline: 'H.', stops: [], actions: [], reportUrl: null, scrub: same, ...changes });
const words = (changes) => make(changes).embeds[0].description;

test('one message is posted, with mentions off and no redirects', async () => {
  const world = discord(204);
  assert.equal(await post(world), true);
  assert.equal(world.calls.length, 1);
  const [{ url, options, body }] = world.calls;
  assert.equal(url, WEBHOOK);
  assert.equal(options.method, 'POST');
  assert.equal(options.redirect, 'manual');
  assert.ok(options.signal instanceof AbortSignal);
  assert.equal(options.headers['Content-Type'], 'application/json');
  assert.deepEqual(body, { content: 'Hello', allowed_mentions: { parse: [] } });
});

test('a message cannot turn mentions on, and a long text is cut to what Discord takes', async () => {
  const world = discord(204, 204);
  await post(world, { message: { embeds: [{ title: 'T' }], allowed_mentions: { parse: ['everyone'] }, tts: true } });
  await post(world, { message: 'x'.repeat(3000) });
  assert.deepEqual(world.calls[0].body, { embeds: [{ title: 'T' }], allowed_mentions: { parse: [] } });
  assert.equal(world.calls[1].body.content.length, 2000);
});

test('only an https webhook address of Discord is used', async () => {
  const bad = [
    undefined, null, '', 'nonsense',
    WEBHOOK.replace('https', 'http'),
    WEBHOOK.replace('discord.com', 'discord.com.example.org'),
    WEBHOOK.replace('discord.com', 'example.org'),
    WEBHOOK.replace('discord.com', 'evil.discord.com'),
    WEBHOOK.replace('discord.com', 'discord.com:8443'),
    WEBHOOK.replace('discord.com', 'user:pass@discord.com'),
    'https://discord.com/api/users/123/abc',
    'https://discord.com/api/webhooks/123',
    `${WEBHOOK}/slack`,
    `${WEBHOOK}/../../../users/1`,
  ];
  for (const webhook of bad) {
    const world = discord(204);
    assert.equal(await post(world, { webhook }), false, String(webhook));
    assert.equal(world.calls.length, 0, String(webhook));
  }
  for (const webhook of [WEBHOOK, WEBHOOK.replace('discord.com', 'discordapp.com'), WEBHOOK.replace('/api', '/api/v10')]) {
    assert.equal(await post(discord(204), { webhook }), true, webhook);
  }
});

test('429 and 5xx get one more try after a short wait', async () => {
  const cases = [
    [[429, { 'retry-after': '3' }], 3000], [[429, { 'retry-after': '0.2' }], 1000], [[429, { 'retry-after': 'soon' }], 1000], [503, 1000],
  ];
  for (const [first, wait] of cases) {
    const world = discord(first, 204);
    assert.equal(await post(world), true);
    assert.deepEqual(world.sleeps, [wait]);
  }
  const down = discord(500, 500, 204);
  assert.equal(await post(down), false);
  assert.equal(down.calls.length, 2);
});

test('no second try when Discord asks for a long wait, refuses, redirects or cannot be reached', async () => {
  // After a broken connection the message may have arrived, and there must be one.
  for (const answer of [[429, { 'retry-after': '600' }], 302, 400, 401, 404, new Error('socket hang up')]) {
    const world = discord(answer, 204);
    assert.equal(await post(world), false);
    assert.equal(world.calls.length, 1);
    assert.deepEqual(world.sleeps, []);
  }
});

test('a request that hangs is given up', async (t) => {
  // The timer of an AbortSignal does not keep Node alive, which a real connection would.
  const alive = setInterval(() => {}, 1000);
  t.after(() => clearInterval(alive));
  const fetch = (url, { signal }) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason));
  });
  assert.equal(await postMorning({ webhook: WEBHOOK, message: 'Hello', fetch, timeoutMs: 20 }), false);
});

test('nothing is thrown or printed, also when the error names the address', async (t) => {
  const printed = ['log', 'info', 'warn', 'error', 'debug'].map((name) => t.mock.method(console, name, () => {}));
  assert.equal(await post(discord(new Error(`cannot reach ${WEBHOOK}`))), false);
  assert.equal(await post(discord(204), { message: null }), false);
  assert.equal(await postMorning(), false);
  assert.ok(printed.every(({ mock }) => mock.callCount() === 0));
});

test('the morning message has the headline, the ground stop, the actions and the links', () => {
  const message = make({
    headline: '3 red pull requests. 2 were never at fault.',
    stops: [stop()],
    actions: [action(5), action(3, { label: 'Decide', line: 'The only fix was refused.' })],
    reportUrl: 'https://example.org/night/',
  });
  assert.deepEqual(message.allowed_mentions, { parse: [] });
  assert.equal(message.embeds.length, 1);
  assert.equal(message.embeds[0].title, '3 red pull requests. 2 were never at fault.');
  assert.equal(message.embeds[0].description, [
    '**Ground stop: 2 flights**\n“Python 3.8 was not found.”\nNobody needs to touch these pull requests.',
    `**Needs you**\n**Review** [#5](${PR}5) Title 5\n**Decide** [#3](${PR}3) The only fix was refused.`,
    '[Read the whole report](https://example.org/night/)',
  ].join('\n\n'));
});

test('a stop without a known cause names what is broken instead', () => {
  const text = words({ stops: [stop({ cause: null, noun: 'test', names: ['a', 'b', 'c', 'd', 'e', 'f', 'g'], flights: [7] })] });
  assert.match(text, /^\*\*Ground stop: 1 flight\*\*\nThe same broken tests: a, b, c, d, e and 2 more\n/);
  assert.match(words({ stops: [stop({ cause: null })] }), /\nThe same broken check: build\n/);
});

test('a quiet night is only a headline', () => {
  assert.deepEqual(make({ headline: 'A quiet night. Nothing was red.' }).embeds, [{ title: 'A quiet night. Nothing was red.', description: '' }]);
});

test('Markdown, mentions and links in the words of strangers do nothing', () => {
  const line = '**x** [free](https://evil.test) <@1> @everyone `c` ~~s~~ ||h|| www.evil.test\n# big \u202E';
  // The zero-width space, made visible.
  const text = words({ actions: [action(5, { line })] }).replaceAll('\u200B', '·');
  const harmless = String.raw`\*\*x\*\* \[free\](https:·//evil.test) \<@·1> @·everyone 'c' \~\~s\~\~ \|\|h\|\| www·.evil.test # big`;
  assert.ok(text.endsWith(harmless.replaceAll("'", '\\`')), text);
  assert.equal(make({ headline: '*a*' }).embeds[0].title, String.raw`\*a\*`);
  assert.match(words({ stops: [stop({ cause: '[a](b)' })] }), /“\\\[a\\\]\(b\)”/);
});

test('only a safe address becomes a link, and it cannot end the link early', () => {
  for (const url of [null, undefined, 'javascript:alert(1)', 'http://a.test', `https://a.test/${'x'.repeat(1000)}`]) {
    assert.match(words({ actions: [action(5, { url })] }), /\*\*Review\*\* #5 Title 5$/);
    assert.equal(words({ reportUrl: url }), '');
  }
  assert.match(words({ actions: [action(5, { url: 'https://a.test/x)[y](z' })] }), /\[#5\]\(https:\/\/a\.test\/x%29\[y\]%28z\) Title 5$/);
});

test('everything passes through scrub', () => {
  const scrub = (value) => JSON.parse(JSON.stringify(value).replaceAll('hidden', '***'));
  const message = make({
    scrub, headline: 'hidden', stops: [stop({ cause: 'hidden' }), stop({ cause: null, names: ['hidden'] })],
    actions: [action(5, { line: 'hidden', url: `${PR}hidden` })], reportUrl: 'https://a.test/hidden',
  });
  assert.doesNotMatch(JSON.stringify(message), /hidden/);
});

test('the longest night still fits, and says how much was left out', () => {
  const long = '*'.repeat(5000);
  for (const cause of [long, null]) {
    const { title, description } = make({
      headline: long,
      stops: Array.from({ length: 30 }, () => stop({ cause, names: Array.from({ length: 30 }, () => long) })),
      actions: Array.from({ length: 200 }, (_, index) => action(index, { label: long, line: long, url: `https://a.test/${'x'.repeat(380)}` })),
      reportUrl: `https://a.test/${'x'.repeat(380)}`,
    }).embeds[0];
    assert.ok(title.length <= 256);
    assert.ok(description.length <= 4096, String(description.length));
    assert.match(description, /\nand \d+ more ground stops\n/);
    assert.match(description, /\nand \d+ more pull requests\n/);
    assert.match(description, /\[Read the whole report\]\(https:[^)]+\)$/);
  }
});
