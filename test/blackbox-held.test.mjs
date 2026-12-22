import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { heldChecks } from '../blackbox/held.mjs';
import { main } from '../blackbox/index.mjs';
import { read, unread } from '../blackbox/verdict.mjs';
import { groundStops } from '../src/decisions.mjs';

const BASE = 'b'.repeat(40);
const LATER = 'c'.repeat(40);
const CAUSE = "The version '3.8' was not found.";
const LIMIT = "GitHub's rate limit is used up.";

const job = (name, conclusion = 'failure', id = 1) => ({ id, name, conclusion, status: conclusion === null ? 'in_progress' : 'completed' });
const said = (...messages) => read(messages.map((message) => ({ annotation_level: 'failure', message })));
const result = (number, extra) => ({ id: `pr${number}-a`, number, status: 'holding', failedChecks: ['unit'], notes: [CAUSE], base: BASE, ...extra });

/** Two held pull requests whose record is all true. A test replaces the part it is about. */
function facts(change = {}, extra = {}) {
  const [stop] = groundStops([result(1, extra), result(2, extra)]);
  return {
    stop,
    baseRuns: [{ sha: BASE, runs: read([job('unit'), job('lint', 'success')]) }],
    notes: [{ name: 'unit', notes: said('Something else.', `${CAUSE}\nMore of it.`) }],
    headRuns: [1, 2].map((number) => ({ number, base: BASE, runs: read([job('unit'), job('lint', 'success')]) })),
    ...change,
  };
}
const judge = (change, extra) => Object.fromEntries(heldChecks(facts(change, extra)).map((entry) => [entry.id, entry]));
const verdicts = (change, extra) => Object.values(judge(change, extra)).map(({ verdict }) => verdict);
const [YES, NO, OPEN] = ['confirmed', 'contradicted', 'not checked'];
const baseWith = (...jobs) => ({ baseRuns: [{ sha: BASE, runs: read(jobs) }] });
const headsWith = (...second) => ({ headRuns: [facts().headRuns[0], { number: 2, base: BASE, runs: read(second) }] });

test('a base that is red on the same names, for the reason in the record, is confirmed', () => {
  const by = judge();
  assert.deepEqual(Object.keys(by), ['base-red', 'base-cause', 'held-innocent']);
  assert.deepEqual(verdicts(), [YES, YES, YES]);
  assert.match(by['base-red'].evidence, /unit.*bbbbbbbb/);
  assert.match(by['base-cause'].evidence, /3\.8/);
  assert.match(by['held-innocent'].evidence, /2 pull requests/);
});

test('a base that is not red on a name is contradicted, and one that does not tell is not checked', () => {
  assert.equal(judge(baseWith(job('unit', 'success')))['base-red'].verdict, NO);
  for (const jobs of [[job('lint')], [job('unit', null)]]) assert.equal(judge(baseWith(...jobs))['base-red'].verdict, OPEN);
  assert.deepEqual(verdicts({ baseRuns: [{ sha: BASE, runs: unread(LIMIT) }] }), [OPEN, YES, OPEN]);
});

test('a held pull request with a red job that the base does not have is contradicted by its number', () => {
  const { verdict, evidence } = judge(headsWith(job('unit'), job('lint')))['held-innocent'];
  assert.equal(verdict, NO);
  assert.match(evidence, /PR 2 is also red on lint/);
  assert.doesNotMatch(evidence, /PR 1\b/);
});

test('a limit that runs out half-way is not checked, and says how many were read', () => {
  const headRuns = [facts().headRuns[0], { number: 2, base: BASE, runs: unread(LIMIT) }];
  const { verdict, evidence } = judge({ headRuns })['held-innocent'];
  assert.equal(verdict, OPEN);
  assert.match(evidence, /^1 of 2 held pull requests read\..*rate limit/);
  // What was read before still counts against the claim.
  headRuns[0].runs = read([job('own')]);
  assert.equal(judge({ headRuns })['held-innocent'].verdict, NO);
});

test('a job that is still running, or a list that is not whole, is no proof of innocence', () => {
  assert.equal(judge(headsWith(job('unit'), job('lint', null)))['held-innocent'].verdict, OPEN);
  const cut = { headRuns: [{ number: 1, base: BASE, runs: read([job('unit')], false) }] };
  assert.equal(judge(cut)['held-innocent'].verdict, OPEN);
  const baseRuns = [{ sha: BASE, runs: read([job('unit')], false) }];
  assert.equal(judge({ baseRuns, ...headsWith(job('unit'), job('lint')) })['held-innocent'].verdict, OPEN);
});

test('each pull request is compared with its own base', () => {
  const baseRuns = [{ sha: BASE, runs: read([job('unit')]) }, { sha: LATER, runs: read([job('unit'), job('lint')]) }];
  const heads = (base) => ({ baseRuns, headRuns: [{ number: 2, base, runs: read([job('unit'), job('lint')]) }] });
  assert.equal(judge(heads(LATER))['held-innocent'].verdict, YES);
  assert.equal(judge(heads(BASE))['held-innocent'].verdict, NO);
});

test('the cause has to be in the notes of GitHub', () => {
  const causeOf = (notes, extra) => judge({ notes }, extra)['base-cause'].verdict;
  assert.equal(causeOf([{ name: 'unit', notes: said('Another reason.') }]), NO);
  const warning = read([{ annotation_level: 'warning', message: CAUSE }, null]);
  assert.equal(causeOf([{ name: 'unit', notes: warning }]), NO);
  assert.equal(causeOf([{ name: 'unit', notes: unread(LIMIT) }, { name: 'unit', notes: said(CAUSE) }]), YES);
  for (const notes of [[], [{ name: 'unit', notes: unread(LIMIT) }], [{ name: 'unit', notes: read([], false) }]]) assert.equal(causeOf(notes), OPEN);
  assert.equal(causeOf([], { notes: [] }), OPEN);
  // The record is scrubbed: a home folder is shortened, and a secret cannot be compared.
  assert.equal(causeOf([{ name: 'unit', notes: said('No /home/runner/work/x') }], { notes: ['No ~/work/x'] }), YES);
  assert.equal(causeOf([{ name: 'unit', notes: said('Bad key abc') }], { notes: ['Bad key ***'] }), OPEN);
});

test('flights held by tests are not confirmed by the names of jobs', () => {
  const by = judge({}, { failures: ['a test'], notes: [] });
  assert.deepEqual([by['base-red'].verdict, by['held-innocent'].verdict], [OPEN, YES]);
  assert.match(by['base-red'].evidence, /not tests/);
});

const NIGHT = JSON.parse(readFileSync(new URL('fixtures/arrow-night.json', import.meta.url), 'utf8'));
const TIP = NIGHT.results[0].base;

/** What GitHub answers about the recorded night, without a token and with at most `limit` requests. */
function recordOf({ limit = 60, change = {} } = {}) {
  const asked = [];
  const names = ['ubuntu-latest (3.8)', 'ubuntu-latest (3.9)'];
  const jobs = [...names.map((name, index) => job(name, 'failure', index + 1)), job('ubuntu-latest (3.12)', 'success', 3)];
  const fetch = async (url) => {
    asked.push(url);
    const { pathname } = new URL(url);
    const id = /check-runs\/(\d+)\/annotations$/.exec(pathname)?.[1];
    const sha = /commits\/(\w+)\/check-runs$/.exec(pathname)?.[1];
    const notes = [{ annotation_level: 'failure', message: `The version '3.${Number(id) + 7}' with architecture 'x64' was not found for Ubuntu 26.04.` }];
    const body = id ? notes : { check_runs: change[sha] ?? jobs };
    return new Response(JSON.stringify(body), { headers: { 'x-ratelimit-remaining': String(limit - asked.length) } });
  };
  return { fetch, asked };
}

async function examine(t, { flags = ['--json'], ...options } = {}) {
  const runsDir = mkdtempSync(join(tmpdir(), 'redeye held '));
  t.after(() => rmSync(runsDir, { recursive: true, force: true, maxRetries: 5 }));
  writeFileSync(join(runsDir, `${NIGHT.shift.runId}-summary.json`), JSON.stringify(NIGHT));
  const { fetch, asked } = recordOf(options);
  const lines = [];
  const now = () => Date.parse('2026-12-23T02:40:00Z');
  const code = await main([NIGHT.shift.runId, ...flags], { env: {}, fetch, print: (text) => lines.push(text), runsDir, now });
  return { code, asked, text: lines.join('\n') };
}

test('recorded: the 22 held pull requests are checked with 25 requests, each sent once', async (t) => {
  const { code, asked, text } = await examine(t);
  const report = JSON.parse(text);
  assert.deepEqual([code, asked.length, new Set(asked).size, report.requests.github], [0, 25, 25, 25]);
  assert.deepEqual([report.stops.length, report.flights.length, report.checkedAt], [1, 0, '2026-12-23T02:40:00.000Z']);
  assert.deepEqual(report.stops[0].checks.map(({ verdict }) => verdict), [YES, YES, YES]);
  assert.equal(report.counts.confirmed, 3);
  assert.equal(report.stops[0].links.base, `https://github.com/TushxrTxndon/arrow-mirror/commit/${TIP}`);
});

test('recorded: a pull request with its own red job turns the exit code, and a used-up limit is told', async (t) => {
  const guilty = NIGHT.results.find(({ number }) => number === 7).sha;
  const own = await examine(t, { change: { [guilty]: [job('lint')] } });
  assert.equal(own.code, 1);
  assert.match(own.text, /PR 7 is also red on lint/);
  const short = await examine(t, { limit: 13 });
  assert.deepEqual([short.code, short.asked.length], [0, 13]);
  assert.match(short.text, /10 of 22 held pull requests read\. GitHub's rate limit is used up/);
});

test('recorded: the ground stop is in the text and in the Markdown', async (t) => {
  const { text } = await examine(t, { flags: [] });
  assert.match(text, /Ground stop, 22 flights, by the public record/);
  assert.doesNotMatch(text, /nothing to ask/);
  const { text: table } = await examine(t, { flags: ['--markdown'] });
  assert.match(table, /Ground stop, 22 flights, \[base commit\]\(https:/);
  const { asked, text: offline } = await examine(t, { flags: ['--offline'] });
  assert.equal(asked.length, 0);
  assert.match(offline, /0 confirmed, 0 contradicted/);
});
