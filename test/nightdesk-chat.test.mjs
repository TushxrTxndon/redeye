import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { chatLines, discordOf, discordText as discordPaste, slackOf, slackText as slackPaste } from '../nightdesk/chat.mjs';
import { readNights } from '../nightdesk/nights.mjs';
import { describeNight } from '../nightdesk/report.mjs';
import { main } from '../nightdesk/tell.mjs';

const LONG_NIGHT = '20261222-224152-402f';
const REPORT = 'https://tushxrtxndon.github.io/redeye/nights/n1.html';
const SLACK = 'https://hooks.slack.com/services/T000/B000/secretslack';
const DISCORD = 'https://discord.com/api/webhooks/123/secret-discord';
const pull = (number) => `https://github.com/a/b/pull/${number}`;
const landed = (number, extra) => ({ id: `d${number}`, number, url: pull(number), status: 'landed', failures: ['lint.black > a.py'], fix: { number: number + 100, url: pull(number + 100) }, ...extra });
const diverted = (number) => ({ id: `q${number}`, number, url: pull(number), status: 'diverted', failures: ['a > b'] });
const held = (number, notes) => ({ id: `h${number}`, number, url: pull(number), status: 'holding', failedChecks: ['lint'], notes });

let root;
before(() => {
  root = mkdtempSync(join(tmpdir(), 'night chat '));
  mkdirSync(join(root, 'runs'));
  writeFileSync(join(root, 'runs', 'n1-summary.json'), JSON.stringify({ shift: { polls: 1, baseBranch: 'main', repo: 'a/b' }, results: [landed(1), diverted(2)] }));
});
after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));

const nightOf = (results, logProblem = '') => describeNight({ ...readNights(join(root, 'runs'), () => {})[0], results, logProblem });
const slackText = (night) => slackOf(night).blocks.map(({ text }) => text.text).join('\n');
const discordText = (night) => discordOf(night).embeds[0].description;

function assertLimits(night) {
  const { blocks: [header, ...sections] } = slackOf(night);
  assert.ok(header.type === 'header' && header.text.text.length <= 150);
  assert.ok(sections.length <= 6);
  for (const { type, text } of sections) assert.ok(type === 'section' && text.type === 'mrkdwn' && text.verbatim && text.text.length <= 3000);
  const { embeds, allowed_mentions: mentions } = discordOf(night);
  assert.equal(embeds.length, 1);
  assert.ok(embeds[0].title.length <= 256 && embeds[0].description.length <= 4096);
  assert.deepEqual(mentions, { parse: [] });
}

test('recorded: the long night in five lines, with each draft linked once', () => {
  const [record] = readNights(join(import.meta.dirname, '../runs'), () => {}).filter(({ runId }) => runId === LONG_NIGHT);
  const night = describeNight(record);
  const { title, lines, url } = chatLines(night);
  assert.equal(title, night.headline);
  assert.equal(url, `https://tushxrtxndon.github.io/redeye/nights/${LONG_NIGHT}.html`);
  assert.deepEqual(lines.map(({ label, links }) => [label, links.length]), [['Needs you', 16], ['Repaired', 9], ['Not at fault', 0], ['What went wrong', 0], ['Report', 1]]);
  assert.match(lines[2].text, /^17 pull requests\. GitHub said: The version '3\.8'/);
  for (const number of [32, 33, 34, 37, 40, 45, 49, 53, 55]) {
    const draft = `https://github.com/TushxrTxndon/arrow-mirror/pull/${number}`;
    assert.equal(slackText(night).split(`<${draft}|Fix PR ${number}>`).length, 2);
    assert.equal(discordText(night).split(`[Fix PR ${number}](${draft})`).length, 2);
  }
  assertLimits(night);
  assert.deepEqual([slackOf(describeNight(record)), discordOf(describeNight(record))], [slackOf(night), discordOf(night)]);
});

test('a quiet night has only the link to the report', () => {
  const night = nightOf([]);
  assert.deepEqual(chatLines(night).lines, [{ label: 'Report', text: 'Nothing was merged.', links: [{ text: 'Open the report', url: REPORT }] }]);
  assertLimits(night);
  assert.deepEqual(chatLines(nightOf([], 'The log is missing.')).lines.map(({ label }) => label), ['What went wrong', 'Report'], 'a trouble of any kind is told');
});

test('sixty pull requests stay inside the limits, and what is left out is counted', () => {
  const long = 'x'.repeat(200);
  const numbers = Array.from({ length: 60 }, (_, index) => index + 1);
  const drafts = nightOf(numbers.map((number) => landed(number, { fix: { number: number + 100, url: `${pull(number + 100)}?${long}` } })));
  const mixed = nightOf([...numbers.map((number) => landed(number)), ...numbers.map((number) => diverted(number + 200)), held(900, ['&*'.repeat(400)])]);
  for (const night of [drafts, mixed]) {
    assertLimits(night);
    for (const text of [slackText(night), discordText(night)]) {
      const shown = text.match(/Fix PR \d+/g).length;
      assert.ok(shown > 0 && text.includes(` and ${60 - shown} more in the report`));
    }
  }
  assertLimits({ ...mixed, headline: '&<*'.repeat(200) });
});

test('strange text mentions nobody, links nowhere and stays text', () => {
  const evil = '@everyone @here <!channel> <@123> <https://evil.example|x> [x](https://evil.example) **a** & b';
  const night = nightOf([held(1, [evil])]);
  const [slack, discord] = [slackText(night), discordText(night)];
  for (const text of [slack, discord]) assert.doesNotMatch(text, /@(?:everyone|here|123)|https:\/\/evil/);
  assert.match(slack, /&lt;!channel&gt;.*&amp; b/);
  assert.deepEqual(slack.match(/<[^>]*>/g), [`<${REPORT}|Open the report>`]);
  assert.doesNotMatch(discord, /(?<!\\)[<|`]/);
  assert.match(discord, /\\\[x\\\]\(.*\\\*\\\*a\\\*\\\*/);
  const titled = { ...night, headline: evil };
  for (const text of [slackOf(titled).text, discordOf(titled).embeds[0].title]) assert.doesNotMatch(text, /@(?:everyone|here|123)|https:\/\/evil|(?<!\\)</);
});

test('an address cannot close its link, and one that is not of GitHub is no link', () => {
  const odd = nightOf([landed(1, { fix: { number: 101, url: 'https://github.com/a|b)(c>' } })]);
  assert.match(slackText(odd), /<https:\/\/github\.com\/a%7Cb%29%28c%3E\|Fix PR 101>/);
  assert.match(discordText(odd), /\[Fix PR 101\]\(https:\/\/github\.com\/a%7Cb%29%28c%3E\)/);
  assert.deepEqual(chatLines(nightOf([landed(1, { fix: { number: 101, url: 'https://evil.example/' } })])).lines[0].links, []);
});

test('the text to paste has full links, for each program in its own way', () => {
  const night = nightOf([landed(1), diverted(2)]);
  const [slack, discord] = [slackPaste(night), discordPaste(night)];
  for (const line of [`PR 2: ${pull(2)}`, `Fix PR 101: ${pull(101)}`]) assert.ok(slack.split('\n').includes(line), line);
  assert.ok(slack.endsWith(`Open the report: ${REPORT}`));
  assert.doesNotMatch(slack, /[<>*|]/);
  for (const link of [`[PR 2](<${pull(2)}>)`, `[Fix PR 101](<${pull(101)}>)`, `[Open the report](<${REPORT}>)`]) assert.ok(discord.includes(link), link);
});

test('sixty pull requests fit into the text to paste, and no link is cut', () => {
  const numbers = Array.from({ length: 60 }, (_, index) => index + 1);
  const evil = '*_&<@'.repeat(100);
  const night = nightOf([...numbers.map((number) => landed(number)), ...numbers.map((number) => diverted(number + 200)), held(900, [evil])]);
  for (const one of [night, { ...night, headline: evil }]) {
    const [slack, discord] = [slackPaste(one), discordPaste(one)];
    assert.ok(slack.length < 4000, `${slack.length}`);
    assert.ok(discord.length < 2000, `${discord.length}`);
    for (const text of [slack, discord]) {
      const shown = text.match(/Fix PR \d+/g).length;
      assert.ok(shown > 0 && text.includes(` and ${60 - shown} more in the report`));
      assert.ok(text.includes(REPORT));
    }
    const known = new Set([REPORT, ...numbers.flatMap((number) => [pull(number + 100), pull(number + 200)])]);
    for (const [address] of slack.matchAll(/https:\/\/\S+/g)) assert.ok(known.has(address), address);
    for (const [, address] of discord.matchAll(/\]\(<([^>]*)>\)/g)) assert.ok(known.has(address), address);
    assert.equal(discord.split('](<').length, discord.split('>)').length);
  }
});

test('the text to paste mentions nobody and links nowhere else', () => {
  const evil = '@everyone @here <!channel> <@123> <@&9> <#5> https://evil.example [x](https://evil.example)\n@here';
  const night = { ...nightOf([held(1, [evil])]), headline: evil };
  for (const text of [slackPaste(night), discordPaste(night)]) {
    assert.doesNotMatch(text, /@(?!\u200B)|<[!#@]|https:\/\/evil/);
    assert.ok(text.includes('everyone'));
  }
  assert.equal(discordPaste(night).match(/(?<!\\)\[/g).length, 1, 'the link to the report');
});

/** Runs the command with a fake fetch and returns { code, output, calls }. */
async function tell(args, env = {}, answer = () => ({ ok: true, status: 200 }), options = {}) {
  const [calls, printed] = [[], []];
  const fetch = async (url, request) => {
    calls.push({ url, request });
    return answer(url, request);
  };
  const code = await main(args, { env, fetch, folder: root, print: (line) => printed.push(line), ...options });
  const output = printed.join('\n');
  assert.doesNotMatch(output, /secret/i, 'no address in the output');
  return { code, output, calls };
}

test('without --send both messages are printed and nothing is sent', async () => {
  const { code, output, calls } = await tell(['n1'], { SLACK_WEBHOOK: SLACK, DISCORD_WEBHOOK: DISCORD });
  assert.deepEqual([code, calls.length], [0, 0]);
  const night = describeNight(readNights(join(root, 'runs'), () => {})[0]);
  for (const payload of [slackOf(night), discordOf(night)]) assert.ok(output.includes(JSON.stringify(payload, null, 2)));
  assert.match(output, /Nothing was sent\./);
});

test('wrong arguments and an unknown night', async () => {
  for (const args of [[], ['../n1'], ['n1', '--sned'], ['n1', '--send', 'x']]) assert.equal((await tell(args)).code, 2);
  const { code, output } = await tell(['n2']);
  assert.equal(code, 1);
  assert.match(output, /there is no night n2/);
});

test('with --send each address that is set gets its own message once', async () => {
  const { code, calls } = await tell(['n1', '--send'], { SLACK_WEBHOOK: SLACK, DISCORD_WEBHOOK: DISCORD });
  assert.equal(code, 0);
  assert.deepEqual(calls.map(({ url }) => url), [SLACK, DISCORD]);
  for (const { request } of calls) {
    assert.deepEqual([request.method, request.redirect, request.headers['Content-Type']], ['POST', 'manual', 'application/json']);
    assert.ok(request.signal instanceof AbortSignal);
  }
  const [slack, discord] = calls.map(({ request }) => JSON.parse(request.body));
  assert.ok(Array.isArray(slack.blocks));
  assert.deepEqual(discord.allowed_mentions, { parse: [] });
  assert.deepEqual((await tell(['n1', '--send'], { DISCORD_WEBHOOK: DISCORD })).calls.map(({ url }) => url), [DISCORD]);
});

test('without an address it says so, and nothing arrived', async () => {
  const { code, output, calls } = await tell(['n1', '--send']);
  assert.deepEqual([code, calls.length], [1, 0]);
  assert.match(output, /no address is set/);
});

test('an address of another place is refused', async () => {
  const slack = ['http://hooks.slack.com/services/T/B/secret', 'https://hooks.slack.com.evil.example/services/T/B/secret', 'https://hooks.slack.com:8443/services/T/B/secret',
    'https://u:secret@hooks.slack.com/services/T/B/x', 'https://hooks.slack.com/workflows/T/B/secret', 'https://hooks.slack.com/services/../secret', 'secret'];
  const discord = ['https://evil.example/api/webhooks/1/secret', 'https://discord.com/api/users/1/secret', 'http://discord.com/api/webhooks/1/secret', DISCORD.replace('discord.com', 'u:p@discord.com')];
  for (const env of [...slack.map((address) => ({ SLACK_WEBHOOK: address })), ...discord.map((address) => ({ DISCORD_WEBHOOK: address }))]) {
    const { code, output, calls } = await tell(['n1', '--send'], env);
    assert.deepEqual([code, calls.length], [1, 0]);
    assert.match(output, /is not the address of a (?:Slack|Discord) webhook/);
  }
});

test('one try: an error, a refusal or a redirect is code 1, and the other channel is told all the same', async () => {
  const fail = () => { throw new Error(`no route to ${SLACK}`); };
  for (const answer of [fail, () => ({ ok: false, status: 500 }), () => ({ ok: false, status: 302 })]) {
    const { code, output, calls } = await tell(['n1', '--send'], { SLACK_WEBHOOK: SLACK, DISCORD_WEBHOOK: DISCORD }, (url) => (url === SLACK ? answer() : { ok: true }));
    assert.deepEqual([code, calls.length], [1, 2]);
    assert.match(output, /did not arrive at Slack\.\ntell: Discord took the message\./);
  }
});

test('a request that hangs is given up', async (t) => {
  // The timer of an AbortSignal does not keep Node alive, which a real connection would.
  const alive = setInterval(() => {}, 1000);
  t.after(() => clearInterval(alive));
  const hang = (url, { signal }) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason));
  });
  const { code, calls } = await tell(['n1', '--send'], { SLACK_WEBHOOK: SLACK }, hang, { timeoutMs: 20 });
  assert.deepEqual([code, calls.length], [1, 1]);
});
