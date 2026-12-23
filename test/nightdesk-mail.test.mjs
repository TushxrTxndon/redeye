import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { gmailLink, headerText, mailOf, mailtoLink, SITE } from '../nightdesk/mail.mjs';
import { readNights } from '../nightdesk/nights.mjs';
import { describeNight } from '../nightdesk/report.mjs';

const LONG_NIGHT = '20261222-224152-402f';
const DRAFTS = [32, 33, 34, 37, 40, 45, 49, 53, 55];
const pull = (number) => `https://github.com/a/b/pull/${number}`;
const held = (number, extra) => ({ id: `a${number}`, number, url: pull(number), status: 'holding', failedChecks: ['lint'], ...extra });
const landed = (number, extra) => ({ id: `a${number}`, number, url: pull(number), title: `Title ${number}`, status: 'landed', failures: ['lint.black > a.py'], fix: { number: number + 100, url: pull(number + 100) }, ...extra });
const diverted = (number, extra) => ({ id: `a${number}`, number, url: pull(number), status: 'diverted', failures: ['a > b'], ...extra });

const nightOf = (results, extra) => describeNight({
  runId: 'n1', shift: { polls: 1, baseBranch: 'main', repo: 'a/b' }, results, events: [], transcript: '', recording: null, seconds: null, reader: '',
  kills: null, check: null, review: null, sample: false, hasLog: false, logProblem: '', ...extra,
});
const recorded = () => describeNight(readNights(join(import.meta.dirname, '../runs'), () => {}).find(({ runId }) => runId === LONG_NIGHT));

/** A mail as { head, text, page }, after a check of its frame. */
function open(mail) {
  assert.doesNotMatch(mail, /[^\r]\n|\r[^\n]|[^\r\n -~]/, 'CRLF and ASCII only');
  assert.ok(mail.split('\r\n').every((line) => line.length <= 78));
  const at = mail.indexOf('\r\n\r\n');
  const head = mail.slice(0, at);
  const boundary = /boundary="([\w-]{1,70})"$/.exec(head)[1];
  const [before, plain, page, end] = mail.slice(at + 4).split(`--${boundary}`);
  assert.deepEqual([before, end], ['', '--\r\n']);
  const [text, markup] = [['plain', plain], ['html', page]].map(([type, part]) => {
    const [headers, body] = part.trim().split('\r\n\r\n');
    assert.equal(headers, `Content-Type: text/${type}; charset=utf-8\r\nContent-Transfer-Encoding: base64`);
    assert.ok(body.split('\r\n').every((line) => /^[\w+/=]{1,76}$/.test(line)));
    return Buffer.from(body, 'base64').toString('utf8');
  });
  return { head, text, page: markup };
}

const linksIn = (page) => [...page.matchAll(/href="([^"]*)"/g)].map(([, url]) => url);
const addressesIn = (text) => text.match(/https:\/\/\S+/g);
const ENTITIES = { '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&amp;': '&' };
const words = (page) => page.replace(/<head>.*<\/head>/s, '').replaceAll(/<[^>]*>/g, ' ').replaceAll(/&(?:lt|gt|quot|#39|amp);/g, (entity) => ENTITIES[entity]);

/** Every line of the text stands in the page too, and both have the same links in the same order. */
function assertSameFacts({ text, page }) {
  assert.deepEqual(addressesIn(text), linksIn(page));
  const shown = words(page).replaceAll(/\s+/g, ' ');
  for (const line of text.split('\r\n').filter(Boolean)) {
    const fact = line.replace(/^- /, '').replace(/: https:\/\/\S+$/, '').trim();
    assert.ok(shown.includes(fact), fact);
  }
}

test('the site has the same address as on the page', () => {
  assert.ok(readFileSync(join(import.meta.dirname, '../nightdesk/frame.mjs'), 'utf8').includes(`const SITE = '${SITE}';`));
});

test('recorded: the mail of the long night has its nine drafts and the numbers of the page', () => {
  const night = recorded();
  const mail = mailOf(night);
  assert.equal(mailOf(recorded()), mail, 'the same bytes twice');
  const opened = open(mail);
  assertSameFacts(opened);
  const { head, text, page } = opened;
  assert.deepEqual(head.split('\r\n'), [
    'X-Unsent: 1', 'Subject: 42 red pull requests. 17 were never at fault.', 'MIME-Version: 1.0', `Content-Type: multipart/alternative; boundary="redeye-${LONG_NIGHT}"`,
  ]);
  for (const number of DRAFTS) {
    const url = `https://github.com/TushxrTxndon/arrow-mirror/pull/${number}`;
    assert.equal(addressesIn(text).filter((one) => one === url).length, 1, url);
    assert.equal(linksIn(page).filter((one) => one === url).length, 1, url);
  }
  assert.equal(text.match(/^ {2}Fix PR /gm).length, DRAFTS.length);
  for (const line of [
    'Good morning, captain.', 'Needs you: 16', 'Repaired, waiting for your review: 9', 'Not at fault: 17', `What went wrong (${night.troubles.length} entries in the report)`,
    '- 12 repairs did not count, in 9 pull requests.', '- Redeye was restarted 3 times. All of them were planned power cuts.', 'Nothing was merged.', `Open the report: ${SITE}nights/${LONG_NIGHT}.html`,
  ]) assert.ok(text.split('\r\n').includes(line), line);
  assert.match(text, /\r\n- 1 draft to doubt\. The fix for PR 48 /);
  assert.match(page, /background-color:#d6182f[^>]*>REDEYE</);
  assert.match(page, /background-color:#ffc72c[^>]*>Open the report<\/a>/);
});

test('a night without red pull requests has no empty group', () => {
  const opened = open(mailOf(nightOf([])));
  assertSameFacts(opened);
  assert.doesNotMatch(opened.text, /Needs you|Repaired|Not at fault|What went wrong|undefined|NaN/);
  assert.deepEqual(addressesIn(opened.text), [`${SITE}nights/n1.html`]);
});

test('a night of 1 and a night of 60', () => {
  assert.match(open(mailOf(nightOf([diverted(1)]))).text, /Needs you: 1\r\n- Who is right, the new code or the old test\? 1 pull request\.\r\n {2}PR 1: https/);
  const numbers = Array.from({ length: 60 }, (_, index) => index + 1);
  const drafts = open(mailOf(nightOf(numbers.map((number) => landed(number)))));
  assertSameFacts(drafts);
  for (const number of numbers) assert.equal(addressesIn(drafts.text).filter((url) => url === pull(number + 100)).length, 1);
  const asked = open(mailOf(nightOf(numbers.map((number) => diverted(number)))));
  assertSameFacts(asked);
  assert.match(asked.text, /60 pull requests\.\r\n(?: {2}PR \d+: \S+\r\n){5} {2}and 55 more in the report\r\n/);
});

test('several causes are told one by one, and the rest is counted', () => {
  const { text } = open(mailOf(nightOf([1, 2, 3, 4].map((number) => held(number, { failedChecks: [`check ${number}`] })))));
  assert.match(text, /Not at fault: 4\r\n(?:- 1 pull request\. The same checks were red on main too\.\r\n){3}- The report has 1 more group\.\r\n/);
});

test('a header takes no line break and is encoded when it is not plain', () => {
  assert.equal(headerText('One\r\nBcc: a@b.c'), 'One Bcc: a@b.c');
  assert.match(headerText('=?UTF-8?Q?x?='), /^=\?UTF-8\?B\?/);
  const plain = 'a plain headline of many words '.repeat(6).trim();
  const folded = headerText(plain).split('\r\n');
  assert.ok(folded.length > 1 && folded.every((row, index) => row.length <= 68 && (index === 0 || /^ \S/.test(row))));
  assert.equal(folded.join(''), plain);
  const long = 'Grüße an 夜 🛫 '.repeat(12).trim();
  const lines = headerText(long).split('\r\n ');
  assert.ok(lines.length > 1 && lines.every((line) => /^=\?UTF-8\?B\?[\w+/=]+\?=$/.test(line) && line.length <= 75));
  const read = lines.map((line) => new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(line.slice(10, -2), 'base64')));
  assert.equal(read.join(''), long);
  const { head } = open(mailOf({ ...nightOf([]), headline: 'Night\r\nTo: x\r\n\r\n<b>é' }));
  assert.equal(head.split(/\r\n(?! )/).length, 4);
  assert.doesNotMatch(head, /^To:/m);
});

test('strange titles add no line, no element and no link', () => {
  const evil = 'x\r\nBcc: a@b.c\r\n\r\n--redeye-n1--<script>alert(1)</script> http://evil.example www.evil.example';
  const opened = open(mailOf(nightOf([landed(1, { title: evil }), held(2, { notes: [evil] })])));
  assertSameFacts(opened);
  assert.doesNotMatch(opened.page, /<script/);
  assert.match(opened.page, /&lt;script&gt;/);
  assert.doesNotMatch(opened.text, /^Bcc|http:\/\/|www\.|a@b/m);
});

test('only an https address of GitHub becomes a link', () => {
  for (const url of ['javascript:alert(1)', 'http://github.com/a', 'https://evil.example/a', 'https://github.com.evil.example/a', 'https://u:p@github.com/a', null]) {
    const opened = open(mailOf(nightOf([landed(1, { fix: { number: 101, url } })])));
    assertSameFacts(opened);
    assert.deepEqual(linksIn(opened.page), [`${SITE}nights/n1.html`], String(url));
    assert.match(opened.text, /\r\n {2}Fix PR 101\r\n/);
  }
});

test('a sample says so, and a merge is denied only when the record does', () => {
  assert.match(open(mailOf(nightOf([], { sample: true }))).head, /Subject: Sample: /);
  assert.match(open(mailOf(nightOf([held(1)]))).text, /Nothing was merged\./);
  assert.doesNotMatch(open(mailOf(nightOf([held(1), { ...held(2), status: 'merged' }]))).text, /Nothing was merged/);
});

/** Both addresses of a night, after a check of their frame, as one { subject, body }. */
function compose(night) {
  const [gmail, mailto] = [gmailLink(night), mailtoLink(night)];
  for (const address of [gmail, mailto]) {
    assert.ok(address.length < 1900, `${address.length}`);
    assert.doesNotMatch(address, /[?&](?:to|cc|bcc)=/i);
    assert.match(address, /^[\w.!~*'()%:/?&=-]+$/);
  }
  const [, su, gmailBody] = /^https:\/\/mail\.google\.com\/mail\/\?view=cm&fs=1&su=([^&]*)&body=([^&]*)$/.exec(gmail);
  const [, subject, body] = /^mailto:\?subject=([^&]*)&body=([^&]*)$/.exec(mailto);
  assert.equal(su, subject);
  const text = decodeURIComponent(body);
  assert.doesNotMatch(text, /[^\r]\n|\r[^\n]/);
  assert.equal(decodeURIComponent(gmailBody), text.replaceAll('\r\n', '\n'));
  return { subject: decodeURIComponent(subject), body: text };
}

test('recorded: the new message is the mail in short', () => {
  const { subject, body } = compose(recorded());
  assert.equal(subject, '42 red pull requests. 17 were never at fault.');
  assert.match(body, /^Good morning, captain\.\r\n42 red.*\r\n\r\nNeeds you: 16\r\n- .*\r\n\r\nRepaired, waiting for your review: 9\r\n- Fix PR 32: .* https:.*\r\n\r\nWhat went wrong/s);
  assert.ok(body.endsWith(`Open the report: ${SITE}nights/${LONG_NIGHT}.html`));
});

test('sixty drafts: whole lines are left out and counted, and no link is cut', () => {
  const numbers = Array.from({ length: 60 }, (_, index) => index + 1);
  for (const title of ['Title', '夜🛫'.repeat(40)]) {
    const night = nightOf(numbers.map((number) => landed(number, { title })));
    for (const one of [night, { ...night, headline: '夜🛫'.repeat(100) }]) {
      const { body } = compose(one);
      const shown = body.match(/^- Fix PR \d+: .*$/gm) ?? [];
      assert.ok(body.includes(`\r\nand ${60 - shown.length} more in the report`));
      for (const line of shown) assert.match(line, /^- Fix PR (\d+): .* https:\/\/github\.com\/a\/b\/pull\/\1$/);
      assert.ok(body.endsWith(`${SITE}nights/n1.html`));
    }
  }
});

test('signs with a meaning in an address stay text of the new message', () => {
  const title = 'a & b # c % d\r\n&to=x@y.z';
  const { subject, body } = compose({ ...nightOf([landed(1, { title })]), headline: title });
  assert.equal(subject, 'a & b # c % d &to=x@\u200By.z');
  assert.ok(body.includes(`\r\n- Fix PR 101: a & b # c % d &to=x@\u200By.z ${pull(101)}\r\n`));
});

test('restarts are called planned only when the record shows the plan', () => {
  const told = (restarts, moments) => open(mailOf({ ...nightOf([]), duty: `On duty from 1, 2 polls, ${restarts}.`, moments })).text;
  const [planned, other] = [{ trouble: 'restart', kill: {} }, { trouble: 'restart' }];
  assert.match(told('1 restart', [planned]), /restarted once\. That was a planned power cut\./);
  assert.match(told('2 restarts', [planned, other]), /restarted 2 times\. 1 of them came from planned power cuts\./);
  assert.match(told('3 restarts', []), /restarted 3 times\. The record shows no plan for that\./);
  assert.doesNotMatch(told('0 restarts', []), /restarted/);
});
