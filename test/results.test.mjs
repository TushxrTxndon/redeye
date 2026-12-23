import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { main, parseArguments } from '../results/index.mjs';
import { END, putBetween, START } from '../results/readme.mjs';

const RUN_ID = '20261223-160000-abcd';
const REPO = 'https://github.com/o/r';
const SHA = 'a'.repeat(40);
const at = (time) => `2026-12-23T${time}Z`;
const SHIFT = { runId: RUN_ID, startedAt: at('16:00:00'), finishedAt: at('22:30:00'), polls: 9, restarts: 0 };
const README = `# Title\n\n${START}\n\n${END}\n\nThe rest.\n`;

const attempt = (change) => ({
  attempt: 1, state: 'completed', lines: 2, seconds: 15, reasons: [], refusedBy: null, gate: { state: 'passed', sha: SHA }, ...change,
});
const flight = (number, status, change) => ({
  id: `pr${number}-aaaaaaaa`, number, title: `Title ${number}`, url: `${REPO}/pull/${number}`, status, why: `Reason ${number}.`,
  failures: [], failedChecks: ['lint'], repairs: [], fix: null, ...change,
});
const landed = (number, change) => flight(number, 'landed', {
  repairs: [attempt()], fix: { number: number + 100, url: `${REPO}/pull/${number + 100}`, sha: SHA }, ...change,
});
const lines = (events) => events.map((event) => `${JSON.stringify(event)}\n`).join('');
const step = (time, name, event = 'step-start') => ({ at: at(time), agent: name, event, flight: 'pr1-aaaaaaaa' });
const tower = (time, event) => ({ at: at(time), agent: 'tower', event });
const watch = (time, event, data) => ({ at: at(time), agent: 'watchman', event, ...data });

/** A repository with one night in it, and the command to run there. `files` are named by their endings. */
function setup(t, { results = [], shift = {}, log = lines([tower('16:00:00', 'shift-start')]), files = {}, readme = README } = {}) {
  const folder = mkdtempSync(join(tmpdir(), 'redeye results '));
  t.after(() => rmSync(folder, { recursive: true, force: true, maxRetries: 5 }));
  mkdirSync(join(folder, 'runs'));
  const put = (name, text) => writeFileSync(join(folder, 'runs', name), text);
  put(`${RUN_ID}-summary.json`, JSON.stringify({ shift: { ...SHIFT, ...shift }, results }));
  if (log !== null) put(`${RUN_ID}.jsonl`, log);
  for (const [ending, text] of Object.entries(files)) put(`${RUN_ID}${ending}`, text);
  if (readme !== null) writeFileSync(join(folder, 'README.md'), readme);
  const warnings = [];
  const run = (...argv) => {
    const said = [];
    const code = main(argv, { folder, print: (text) => said.push(text), warn: (text) => warnings.push(text) });
    return { code, text: said.join('\n') };
  };
  return { folder, put, run, warnings, readme: () => readFileSync(join(folder, 'README.md'), 'utf8') };
}

test('a night with every status: the parts add up, and nothing is left out', (t) => {
  const results = [
    landed(1), flight(2, 'cleared', { repairs: [attempt({ gate: null })] }), flight(3, 'holding'), flight(4, 'holding'),
    flight(5, 'turbulence'), flight(6, 'diverted'), flight(7, 'rebooked'), flight(8, 'lost*'),
  ];
  const { text, code } = setup(t, { results }).run();
  assert.equal(code, 0);
  assert.equal(text.split('\n')[0], '**8 red pull requests. 2 repaired, 2 were never at fault, 1 flaky, 1 needs a person, '
    + '1 changed by its author meanwhile, 1 with a status that is not known here (lost\\*).**');
  assert.match(text, /lasted 6 h 30 min, from 2026-12-23 16:00:00 UTC until 2026-12-23 22:30:00 UTC\. 0 restarts\./);
  assert.ok(text.includes(`| [PR 1](${REPO}/pull/1) Title 1 | 1 check: lint | 2 | 15 | 1 | passed | [draft 101](${REPO}/pull/101) |`));
  assert.ok(text.includes(`| [PR 2](${REPO}/pull/2) Title 2 | 1 check: lint | 2 | 15 | 1 | not checked | not published |`));
  assert.ok(text.includes(`- [PR 6](${REPO}/pull/6): Reason 6.`));
  assert.ok(text.endsWith(`[the log](runs/${RUN_ID}.jsonl), the report: missing.`));
});

test('a pull request that was flown twice counts once, by its newest flight', (t) => {
  const { text } = setup(t, { results: [flight(1, 'rebooked'), landed(1, { id: 'pr1-bbbbbbbb' })] }).run();
  assert.match(text, /^\*\*1 red pull request\. 1 repaired\.\*\*/);
  assert.match(text, /1 earlier flight of the same pull requests is not counted/);
});

test('a night without repairs or without any pull request says so', (t) => {
  const { text } = setup(t, { results: [flight(3, 'holding')] }).run();
  assert.match(text, /1 red pull request\. 0 repaired, 1 was never at fault\./);
  assert.match(text, /No pull request was repaired\./);
  assert.match(text, /No repair was tried\.\n\nNo pull request needs a person\./);
  assert.match(setup(t).run().text, /^\*\*0 red pull requests\.\*\*/);
  assert.match(setup(t, { shift: { polls: 0 } }).run().text, /^Redeye could not see GitHub/);
});

test('a repair of the formatter took no second of Tirion, and is not put down to it', (t) => {
  const laid = attempt({ by: 'formatter', session: null, seconds: 0, tokens: null });
  const { text } = setup(t, { results: [landed(1, { repairs: [laid] })] }).run();
  assert.match(text, /1 check: lint \| 2 \| 0 \| 1 \| passed \|/);
  assert.doesNotMatch(text, /null|by Tirion/);
});

test('what the record does not have is not checked', (t) => {
  const bare = landed(1, { title: null, failedChecks: null, repairs: null, fix: null });
  const other = landed(2, { repairs: [attempt({ seconds: null, gate: { state: 'passed', sha: 'b'.repeat(40) } })], failures: ['a > b', 'a > c', 'a > d'] });
  const { text } = setup(t, { results: [bare, other], shift: { restarts: null, startedAt: null } }).run(RUN_ID);
  assert.match(text, /title not recorded \| not checked \| not checked \| not checked \| not checked \| not checked \| not checked \|/);
  assert.match(text, /3 tests: b, c and 1 more \| 2 \| not checked \| 1 \| not checked \|/);
  assert.match(text, /started: not checked\. Its end is not in the record\. Restarts: not checked\./);
});

test('refused repairs name who refused them, and the sizes count what stayed in the draft', (t) => {
  const refused = (refusedBy, change) => attempt({ refusedBy, reasons: [`Because of ${refusedBy}`], gate: null, ...change });
  const repairs = [
    refused('Mechanic'), refused('Inspector'), refused('Reviewer'), refused('Dispatcher', { gate: { state: 'failed', sha: SHA }, lines: 5 }),
    refused('Dispatcher', { lines: 7, reasons: ['x'.repeat(500)] }), refused('Oracle'), refused(null, { state: 'failed', reasons: [], attempt: null }), attempt(),
  ];
  const { text } = setup(t, { results: [landed(1, { repairs })] }).run();
  for (const who of ['a rule of ours', 'the tests', 'the reviewer', 'SonarQube', "GitHub's checks", 'Oracle']) assert.ok(text.includes(`refused by ${who}: `), who);
  assert.match(text, /attempt 7, not finished by Tirion: No reason was recorded\./);
  assert.match(text, /: x{159}…\n/);
  assert.match(text, /\| 14 \| 120 \| 8 \| passed \|/);
});

test('each list stops after ten lines and says how many are left', (t) => {
  const repairs = [attempt({ refusedBy: 'Inspector', reasons: ['Red.'] })];
  const { text } = setup(t, { results: Array.from({ length: 13 }, (_, index) => flight(index + 1, 'diverted', { repairs })) }).run();
  assert.equal(text.match(/^- \[PR/gm).length, 20);
  assert.equal(text.match(/^- and 3 more in the report$/gm).length, 2);
});

test('the planned kills are told with what the log says after each', (t) => {
  const log = lines([
    tower('16:00:00', 'shift-start'), step('16:10:00', 'mechanic-repair'),
    tower('16:20:12.500', 'shift-resume'), step('16:20:13', 'mechanic-repair'), step('16:30:00', 'mechanic-repair', 'step-done'),
    step('16:40:00', 'new-step'),
  ]);
  const killed = (time, name, plannedAt, data) => watch(time, 'killed', { step: name, flight: 'pr1-aaaaaaaa', ...data, plannedAt: at(plannedAt) });
  const watchman = lines([
    watch('16:00:01', 'planned', { kills: [at('16:15:00'), at('16:35:00'), at('17:00:00')] }),
    killed('16:20:00', 'mechanic-repair', '16:15:00', { during: 'repair' }), killed('16:40:01', 'new-step', '16:35:00'),
    watch('22:30:00', 'skipped', { plannedAt: at('17:00:00'), why: 'no step was running any more' }),
  ]);
  const files = { '-watchman.jsonl': `${watchman}{"at"` };
  const { text } = setup(t, { results: [landed(1)], shift: { restarts: 3 }, log, files }).run();
  assert.match(text, /3 restarts, 1 of them planned\./);
  assert.match(text, /3 kills of Redeye were planned, 2 took place\./);
  assert.ok(text.includes('| 2026-12-23 16:15:00 UTC | 2026-12-23 16:20:00 UTC | mechanic-repair, PR 1 | 13 s | mechanic-repair |'));
  assert.ok(text.includes('| new-step, PR 1 | none | no step of this pull request |'));
  assert.match(text, /did not take place: no step was running any more\./);
  assert.match(text, /1 line in the file of the watchman could not be read/);

  const blind = setup(t, { shift: { restarts: 3 }, log: null, files }).run().text;
  assert.match(blind, /3 restarts, not checked how many of them planned\./);
  assert.match(blind, /pr1-aaaaaaaa \| not checked \| not checked \|/);
});

test('a plug that came too late, and a watchman without a plug', (t) => {
  const late = lines([watch('16:00:01', 'skipped', { kills: 2, why: 'the first third of the night is over' })]);
  assert.match(setup(t, { files: { '-watchman.jsonl': late } }).run().text, /2 kills of Redeye were planned, 0 took place\./);
  assert.match(setup(t, { files: { '-watchman.jsonl': lines([watch('16:00:01', 'started')]) } }).run().text, /No kill was planned\./);
});

test('without a watchman file only the restarts are counted', (t) => {
  const { text } = setup(t, { shift: { restarts: 2 } }).run();
  assert.match(text, /2 restarts\./);
  assert.doesNotMatch(text, /planned|kill/i);
});

test('the report of blackbox is told with each contradicted claim, and only when it is of this night', (t) => {
  const bad = { title: 'The gate passed', verdict: 'contradicted', evidence: 'It @failed' };
  const report = (change) => JSON.stringify({
    runId: RUN_ID, counts: { confirmed: 14, contradicted: 2, 'not checked': 1 }, requests: { github: 9, sonar: 0 },
    checks: [bad], stops: [], flights: [{ id: 'pr1-aaaaaaaa', checks: [bad, { ...bad, verdict: 'confirmed' }] }], ...change,
  });
  const told = (text) => {
    const world = setup(t, { results: [landed(1)], files: { '-blackbox.json': text } });
    return { ...world.run(), warnings: world.warnings };
  };
  const { text, warnings } = told(report());
  assert.match(text, /public records of GitHub: 14 confirmed, 2 contradicted, 1 not checked\./);
  assert.match(text, /- Contradicted, the night: The gate passed\. It @\u200Bfailed\.\n- Contradicted, PR 1: The gate passed\./);
  assert.equal(text.match(/^- Contradicted/gm).length, 2);
  assert.equal(warnings.length, 0);
  assert.match(told(report({ requests: { github: 0, sonar: 0 } })).text, /nobody else was asked/);
  for (const unusable of ['{', 'null', report({ runId: 'other' }), report({ counts: { confirmed: '<b>' } })]) {
    const { text: without, warnings: said } = told(unusable);
    assert.match(without, /node blackbox\/index\.mjs 20261223-160000-abcd --json/);
    assert.equal(said.length, 1);
  }
});

test('nothing that a stranger wrote works in the README', (t) => {
  const evil = `![x](https://evil.example/a.png) <img src=x> [y](javascript:z) @octocat o/r#12 GH-34 **b** | cell\n# head ${END} www.evil.example`;
  const refused = attempt({ refusedBy: evil, reasons: [evil], gate: { state: evil } });
  const results = [
    landed(1, { title: evil, failures: [evil], repairs: [refused, attempt()] }), flight(2, 'diverted', { why: evil }), flight(3, evil),
    flight(4, 'diverted', { url: 'https://github.com.evil.example/o/r/pull/4' }), flight(5, 'diverted', { url: 'http://github.com/o/r/pull/5' }),
    flight(6, 'diverted', { url: `${REPO}/pull/7` }), flight(7, 'diverted', { url: 'javascript:alert(1)' }), flight(evil, 'diverted'),
  ];
  const world = setup(t, { results, files: { '-watchman.jsonl': lines([watch('16:20:00', 'killed', { step: evil, flight: evil, plannedAt: evil })]) } });
  const { text } = world.run();
  assert.doesNotMatch(text, /<|@octocat|#12|GH-34|https:\/\/evil|www\.evil|(?<!\\)\*\*b/);
  const links = [...text.matchAll(/(?<!\\)\]\(([^)]*)\)/g)].map(([, url]) => url);
  assert.ok(links.length > 4);
  for (const url of links) assert.match(url, /^(?:https:\/\/github\.com\/o\/r\/pull\/\d+|runs\/[\w.-]+)$/);
  for (const line of text.split('\n').filter((one) => one.startsWith('| [PR'))) assert.equal(line.match(/(?<!\\)\|/g).length, 8);
  assert.match(text, /^- PR 4: /m);
  assert.equal(world.run('--write').code, 0);
  assert.equal(world.run('--write').code, 0, 'the marker in the title did not get in');
});

test('--write changes only what is between the markers, twice gives the same, and runs/ stays as it is', (t) => {
  for (const lineEnd of ['\n', '\r\n']) {
    const { folder, run, readme } = setup(t, { results: [landed(1, { title: "costs $& and $'" })], readme: README.replaceAll('\n', lineEnd) });
    const before = readdirSync(join(folder, 'runs'));
    assert.equal(run('--write').code, 0);
    const once = readme();
    assert.equal(run(RUN_ID, '--write').code, 0);
    assert.equal(readme(), once);
    assert.ok(once.startsWith(`# Title${lineEnd}${lineEnd}${START}${lineEnd}${lineEnd}**1 red`));
    assert.ok(once.endsWith(`${lineEnd}${lineEnd}${END}${lineEnd}${lineEnd}The rest.${lineEnd}`));
    assert.equal(once.replaceAll(lineEnd, '').match(/[\r\n]/), null);
    assert.deepEqual(readdirSync(join(folder, 'runs')), before);
    assert.deepEqual(readdirSync(folder).toSorted((a, b) => a.localeCompare(b)), ['README.md', 'runs']);
  }
  assert.equal(putBetween(`${START}${END}`, 'a\nb'), `${START}\n\na\nb\n\n${END}`);
});

test('markers that are missing, doubled or in the wrong order stop --write, and nothing is changed', (t) => {
  const wrong = [`${START}\n`, `${END}\n`, 'none', `${START}${START}${END}`, `${START}${END}${END}`, `${END}\n${START}`];
  for (const text of wrong) {
    const { run, readme, warnings } = setup(t, { readme: text });
    assert.equal(run('--write').code, 1);
    assert.match(warnings[0], /marker .*README\.md was not changed/);
    assert.equal(readme(), text);
  }
  assert.equal(setup(t, { readme: null }).run('--write').code, 1);
});

test('without an id the longest finished night is taken', (t) => {
  const { put, run } = setup(t);
  const other = (runId, shift) => put(`${runId}-summary.json`, JSON.stringify({ shift: { ...SHIFT, runId, ...shift }, results: [] }));
  other('20261223-160000-0001', { finishedAt: null });
  other('20261223-160000-0002', { finishedAt: at('16:05:00') });
  other('20261223-160000-0003', { finishedAt: at('23:30:00') });
  put('20261223-160000-0004-summary.json', '{');
  put('sample-summary.json', '{}');
  assert.match(run().text, /Night 20261223-160000-0003 lasted 7 h 30 min/);
  assert.match(run('20261223-160000-0001').text, /Its end is not in the record/);
});

test('a night that is not there, is damaged or belongs to another one is an error', (t) => {
  const { folder, put, run, warnings } = setup(t, { shift: { runId: '20261223-160000-ffff' } });
  put('20261223-160000-0004-summary.json', '{');
  for (const runId of ['20261223-160000-0009', '20261223-160000-0004', RUN_ID]) assert.equal(run(runId).code, 1);
  assert.match(warnings.join('\n'), /there is no night.*\n.*not in the form.*\n.*belongs to another night/);
  rmSync(join(folder, 'runs'), { recursive: true });
  assert.equal(run().code, 1);
  assert.match(warnings.at(-1), /no finished night/);
});

test('only a run id is taken from the command line, never a path', (t) => {
  assert.deepEqual(parseArguments([RUN_ID, '--write']), { runId: RUN_ID, write: true });
  assert.deepEqual(parseArguments([]), { runId: null, write: false });
  for (const argv of [[`runs/${RUN_ID}`], [`${RUN_ID}.jsonl`], [`../${RUN_ID}`], ['..'], [''], [RUN_ID, RUN_ID], ['--out', 'x']]) {
    assert.equal(parseArguments(argv), null, argv.join(' '));
  }
  const { run, warnings } = setup(t);
  assert.equal(run('--nothing').code, 2);
  assert.match(warnings[0], /^Usage/);
});

test('invented flights are called invented', (t) => {
  const { put, run } = setup(t);
  put('SAMPLE.txt', '');
  assert.match(run().text, /^These flights are invented/);
});
