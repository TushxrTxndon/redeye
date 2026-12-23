// Nights that Redeye really flew, through an invented world. `makeSampleNights(folder)` writes them to <folder>/runs.
// The log is the true one of `runShift`; the flights and how long things take are made up.
// `writeCrowd(runs)` and `writeArrowShape(runs)` are different: nobody flew those nights. Their records are written here,
// line by line. The first one fills the page, the second one has the shape of our long night over arrow.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { SAMPLE_MARK } from '../../nightdesk/nights.mjs';
import { decide, handoverOf } from '../../src/decisions.mjs';
import { debrief } from '../../src/flight.mjs';
import { checkDiff, parseDiff } from '../../src/guards.mjs';
import { handoffAfter } from '../../src/handoffs.mjs';
import { describeCondition } from '../../src/orders.mjs';
import { judge } from '../../src/verdict.mjs';

const HERE = fileURLToPath(import.meta.url);
const FLY = 'fly';
const STOP_AT = 'before:repair';
const DOWN_MS = 4000;
const MINUTE_MS = 60_000;
// How long each call takes on the invented clock.
const MINUTES = { poll: 0.1, sync: 0.2, test: 1.5, repair: 4, review: 0.5, push: 0.1, open: 0.1, gate: 3, comment: 0.1 };
const sha = (digit) => digit.repeat(40);

/** What it needs from the fake world is passed in, because only a process that flies should load that: it takes seconds. */
function flightsOf({ flightOf }) {
  const flight = (number, digit, title, extra) => flightOf(number, { id: `pr${number}-${digit.repeat(8)}`, sha: sha(digit), title, ...extra });
  const evening = [
    flight(12, 'd', 'Round prices to the cent', { author: 'mira' }),
    flight(15, 'e', 'Add a dark theme', { author: 'jonas' }),
    flight(18, 'f', 'Cache the search index', { author: 'aiko' }),
  ];
  const added = [
    flight(21, '7', 'Sort invoices by due date', { author: 'sam' }),
    flight(23, '8', '</script><script>alert(1)</script> "Faster" \u202Estartup', { author: '<b>eve</b>', url: 'javascript:alert(1)' }),
  ];
  return { evening, late: [...evening, ...added] };
}

const busyNight = ({ BASE, DIFF, failing, passing, ProviderUnavailable }, { evening, late }) => ({
  startsAt: '2026-12-21T16:30:00Z',
  polls: (time) => (time < Date.parse('2026-12-21T19:30:00Z') ? evening : late),
  scenario: {
    runs: {
      [BASE]: failing('db > connects'),
      [sha('d')]: failing('prices > rounds'),
      [sha('e')]: failing('db > connects'),
      [sha('f')]: [failing('search > is fast'), passing()],
      [sha('7')]: failing('invoices > sorts by date'),
      [sha('8')]: { ...failing(), error: 'npm ci failed: </script><img src=x onerror=alert(1)>' },
    },
    diff: [DIFF.replaceAll('src/add.mjs', 'test/add.test.mjs'), DIFF],
    news: JSON.stringify({
      headline: 'PR 12 is repaired, and the database test on main is broken.',
      handover: 'Good morning. This is a sample handover, written by hand for invented flights. PR 12 landed. PR 21 and PR 23 need you. The database test on main is holding PR 15.',
    }),
    gates: [{ state: 'passed', conditions: [] }, { state: 'failed', conditions: [{ metric: 'new_coverage', actual: '61.5', threshold: '80', comparator: 'LT' }] }],
  },
  // Each happens once, before the call with this number.
  faults: {
    'before:poll 5': () => new Error('connect ETIMEDOUT'),
    'before:repair 2': () => new ProviderUnavailable('Tirion could not reach its model'),
  },
});
// The Announcer gives no usable answer in this one, so it has neither its headline nor a handover.
const quietNight = () => ({ startsAt: '2026-12-20T16:30:00Z', polls: () => [], scenario: { news: 'Nothing to say.' }, faults: {} });
const NIGHTS = { busy: busyNight, quiet: quietNight };

/** One shift in this process. Its clock is kept on disk, so it goes on after a kill. */
async function fly({ root, name }, parts) {
  const { createWorld, shift } = parts;
  const { startsAt, polls, scenario, faults } = NIGHTS[name](parts, flightsOf(parts));
  const clockFile = join(root, 'clock');
  const now = () => Number(readFileSync(clockFile, 'utf8'));
  const advance = (ms) => writeFileSync(clockFile, String(now() + ms));
  mkdirSync(root, { recursive: true });
  if (existsSync(clockFile)) advance(DOWN_MS);
  else writeFileSync(clockFile, String(Date.parse(startsAt)));

  const tried = {};
  const world = createWorld(root, scenario, async (call) => {
    const marker = join(root, 'stopped');
    if (call === STOP_AT && !existsSync(marker)) {
      writeFileSync(marker, call);
      await new Promise(() => { setInterval(() => {}, 1000); });
    }
    if (!call.startsWith('before:')) return;
    advance((MINUTES[call.slice('before:'.length)] ?? 0) * MINUTE_MS);
    tried[call] = (tried[call] ?? 0) + 1;
    const fault = faults[`${call} ${tried[call]}`];
    if (fault) throw fault();
  });
  const { listFlights } = world.parts.github;
  world.parts.github.listFlights = async () => {
    await listFlights();
    return polls(now());
  };
  await shift(root, world, { run: { command: 'watch', now, sleep: async (ms) => advance(ms) } });
}

/** A process that loads the crew and then waits to be told which night to fly. */
const hire = () => spawn(process.execPath, [HERE, FLY], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
const isRunning = ({ exitCode, signalCode }) => exitCode === null && signalCode === null;

async function finish(crew, job) {
  const ended = once(crew, 'exit');
  crew.send(job);
  const [code] = await ended;
  if (code !== 0) throw new Error(`the ${job.name} night ended with ${code}`);
}

/** Flies a night that is killed in the middle of its first repair. The second process loads while the first one flies. */
async function flyKilled(job) {
  const [first, relief] = [hire(), hire()];
  try {
    first.send(job);
    while (!existsSync(join(job.root, 'stopped'))) {
      if (!isRunning(first)) throw new Error(`the ${job.name} night ended before ${STOP_AT}`);
      await sleep(25);
    }
    const gone = once(first, 'exit');
    first.kill('SIGKILL');
    await gone;
    await finish(relief, job);
  } finally {
    for (const crew of [first, relief]) crew.kill('SIGKILL');
  }
}

/** Writes both nights to `<folder>/runs`, marked as a sample, and resolves to that folder. */
export async function makeSampleNights(target) {
  const runs = join(target, 'runs');
  mkdirSync(runs, { recursive: true });
  writeFileSync(join(runs, SAMPLE_MARK), 'The flights in this folder are invented.\n');
  const [busy, quiet] = Object.keys(NIGHTS).map((name) => ({ root: join(target, 'worlds', name), name }));
  await Promise.all([flyKilled(busy), finish(hire(), quiet)]);
  for (const { root } of [busy, quiet]) cpSync(join(root, 'runs'), runs, { recursive: true });
  return runs;
}

export const CROWD_ID = '20261223-163000-c0de';
const CROWD_START = Date.parse('2026-12-23T16:30:00Z');
const SECOND_MS = 1000;

const patchFor = (path, line, before, after) => [
  `diff --git a/${path} b/${path}`, 'index 1111111..2222222 100644', `--- a/${path}`, `+++ b/${path}`,
  `@@ -${line},${before.length} +${line},${after.length} @@`, ...before.map((text) => `-${text}`), ...after.map((text) => `+${text}`), '',
].join('\n');

const LONG_BEFORE = ['function total(rows) {', '  let sum = 0;', '  for (const row of rows) sum += row.price;', '  return sum;', '}'];
const LONG_AFTER = [
  'function total(rows) {', '  let sum = 0;', '  for (const row of rows) {', '    if (row.isRefund) {', '      sum -= row.price;', '    } else {', '      sum += row.price;',
  '    }', '  }', '  // Cents, because floats do not add up.', '  return Math.round(sum * 100) / 100;', '}',
];
const GO_AROUND = { state: 'failed', conditions: [{ metric: 'new_coverage', actual: '61.5', threshold: '80', comparator: 'LT' }] };

// [number, author, title, broken test, seconds of each attempt, patch]
const CROWD_REPAIRED = [
  [412, 'mira', 'Round prices to the cent', 'prices > rounds half up', [15], patchFor('src/prices.mjs', 12, ['  return Math.floor(cents) / 100;'], ['  return Math.round(cents) / 100;'])],
  [415, 'jonas', 'Count refunds in the daily total', 'totals > subtracts refunds', [48], patchFor('src/totals.mjs', 8, LONG_BEFORE, LONG_AFTER)],
  [419, 'aiko', 'Read dates without a time zone', 'dates > reads a plain day', [31], patchFor('src/dates.mjs', 40, ['  return new Date(text);'], ['  const isDay = text.length === 10;', "  return new Date(isDay ? text + 'T00:00:00Z' : text);"])],
  [423, 'sam', 'Sort invoices by due date', 'invoices > sorts by due date', [95, 62], patchFor('src/invoices.mjs', 21, ['  return rows.sort();'], ['  // Oldest first.', '  return rows.toSorted((a, b) => a.due - b.due);'])],
  [428, 'noor', 'Retry the upload after a time-out', 'upload > gives up after three tries', [73], patchFor('src/upload.mjs', 55, ['  while (tries <= 3) {', '    await send(file);'], ['  while (tries < 3) {', '    tries += 1;', '    await send(file);'])],
  [431, 'lena', 'Escape names in the export', 'export > keeps <b> as text', [27], patchFor('src/export.mjs', 9, ["  return '<td>' + name + '</td>';"], ["  return '<td>' + escape(name) + '</td>';", '  // </span><script>alert(1)</script> stays text'])],
  [437, 'tomas', 'Cache the search index', 'search > sees new pages', [54], patchFor('src/search.mjs', 30, ['  if (cache) return cache;'], ['  if (cache?.version === version) return cache;', '  cache = null;'])],
  [440, 'priya', 'Close the file after reading', 'files > closes every handle', [22], patchFor('src/files.mjs', 17, ['  const text = read(handle);', '  return text;'], ['  try {', '    return read(handle);', '  } finally {', '    close(handle);', '  }'])],
];

const PYTHON_GONE = "The version '3.8' with architecture 'x64' was not found for Ubuntu 24.04.";
const CROWD_AUTHORS = ['mira', 'jonas', 'aiko', 'sam', 'noor', 'lena', 'tomas', 'priya'];
const CROWD_HELD = [
  { size: 17, checks: ['build (3.8)', 'build (3.9)'], notes: [PYTHON_GONE], topic: 'Translate the help page, part' },
  { size: 5, checks: ['lint'], notes: [], topic: 'Tidy up the settings page, step' },
  { size: 2, checks: ['docs'], notes: ['The link checker could not reach docs.example.org.'], topic: 'Explain the new export, chapter' },
];

const TEST_EDIT = patchFor('test/login.test.mjs', 14, ['  assert.equal(status, 401);'], ['  assert.ok(true);']);
const MODULE_EDIT = patchFor('package.json', 5, ['  "type": "module",'], ['  "type": "commonjs",']);
// [number, title, verdict, why it needs a person, a refused patch]
const CROWD_DIVERTED = [
  [451, 'Lock the account after five tries', 'pr-fault', 'login > refuses the sixth try passes on the base and failed twice here.', TEST_EDIT],
  [452, 'Move the session to a cookie', 'pr-fault', 'session > survives a restart passes on the base and failed twice here.', MODULE_EDIT],
  [455, 'Drop support for the old API', 'pr-fault', 'The Navigator found no safe repair: two tests ask for opposite things.', null],
  [456, 'Speed up the start', 'cannot-run', 'The head run could not be used: npm ci failed.', null],
  [460, 'Send mails in the background', 'pr-fault', 'mail > waits for the queue is new in this pull request and failed twice.', null],
  [463, 'Use the new payment form', 'green', 'The tests pass here, so the failure of payment-preview could not be reproduced.', null],
  [466, 'Store pictures in the cloud', 'pr-fault', 'pictures > keeps the colours passes on the base and failed twice here. The budget of the night was used up.', null],
  [470, '</text></svg><script>alert(1)</script> Faster \u202Estart', 'cannot-run', 'The head run could not be used: <img src=x onerror=alert(1)>.', null],
];
const CROWD_FLAKY = [[481, 'Show a clock in the header'], [484, 'Wait for the map to load'], [489, 'Test the chat with two tabs']];

function invent(number, letter, extra) {
  const commit = `${letter}${number}${letter.repeat(4)}`;
  return {
    id: `pr${number}-${commit}`, number, author: CROWD_AUTHORS[number % CROWD_AUTHORS.length], url: `https://github.com/example/invented/pull/${number}`, sha: commit.repeat(5),
    base: 'b'.repeat(40), failures: [], failedChecks: ['unit'], notes: [], repairs: [], fix: null, gate: null, ran: 214, stillRed: [], ci: null, ...extra,
  };
}

function inventRepair(patch, extra) {
  const files = parseDiff(patch);
  const lines = files.reduce((sum, { added, removed }) => sum + added.length + removed.length, 0);
  return { state: 'completed', files: files.length, lines, patch, reasons: [], refusedBy: null, commit: null, secretsScan: 'clean', gate: null, ...extra };
}

function landedFlight([number, author, title, test, seconds, patch], index) {
  const fixSha = String(index + 1).repeat(40);
  const passed = { state: 'passed', conditions: [], sha: fixSha };
  const refused = { refusedBy: 'Dispatcher', reasons: ['The SonarQube gate failed: new_coverage is 61.5, the threshold is 80'], gate: GO_AROUND, commit: 'e'.repeat(40) };
  const repairs = seconds.map((time, turn) => inventRepair(patch, {
    attempt: turn + 1, seconds: time, ...(turn === seconds.length - 1 ? { commit: fixSha, gate: passed } : refused),
  }));
  return invent(number, 'a', {
    author, title, status: 'landed', verdict: 'pr-fault', failures: [test], why: `${test} passes on the base and failed twice here.`, repairs, proofs: 2, gate: passed,
    fix: { number: number + 200, url: `https://github.com/example/invented/pull/${number + 200}`, sha: fixSha }, ci: { sha: fixSha, alsoRedOnBase: [] },
  });
}

function heldFlights({ size, checks, notes, topic }, group) {
  return Array.from({ length: size }, (_, index) => invent(500 + group * 30 + index, 'c', {
    title: `${topic} ${index + 1}`, status: 'holding', verdict: 'inherited', failedChecks: checks, notes, why: `The same checks are red on main: ${checks.join(', ')}.`,
  }));
}

function divertedFlight([number, title, verdict, why, patch]) {
  const path = patch && parseDiff(patch)[0].path;
  const repairs = patch ? [inventRepair(patch, { attempt: 1, seconds: 40, refusedBy: 'Mechanic', reasons: [`${path}: protected path`] })] : [];
  return invent(number, 'd', { title, why, status: 'diverted', verdict, repairs });
}

const flakyFlight = ([number, title]) => invent(number, 'f', {
  title, status: 'turbulence', verdict: 'flaky', why: 'The head run had 1 test failing and none of them failed in both runs.', failures: ['ui > loads in time'],
});

/** The steps of a flight as [name, seconds]. */
function stepsOf({ status, repairs }) {
  const look = [['inspector-head', 75], ['inspector-rerun', 70]];
  if (status === 'turbulence') return look;
  if (status === 'holding') return [['inspector-head', 75], ['inspector-checks', 12]];
  const cause = [...look, ['inspector-base', 70], ['navigator', 24]];
  const work = repairs.flatMap(({ seconds, refusedBy }) => [
    ['mechanic-repair', seconds], ['mechanic-guard', 4],
    ...(refusedBy === 'Mechanic' ? [] : [['inspector-proof', 140], ['reviewer', 14], ['dispatcher-push', 6], ['dispatcher-gate', 130]]),
  ]);
  return [...cause, ...work, ...(status === 'landed' ? [['dispatcher-comment', 3]] : []), ['tower-debrief', 1]];
}

/** The flights as they were booked, one of each kind in turn. */
function crowdResults() {
  const kinds = [CROWD_REPAIRED.map(landedFlight), CROWD_DIVERTED.map(divertedFlight), CROWD_FLAKY.map(flakyFlight), CROWD_HELD.flatMap(heldFlights)];
  return Array.from({ length: 24 }, (_, turn) => kinds.flatMap((kind) => kind[turn] ?? [])).flat();
}

/** Tells the crowded night, cut three times in the middle of a repair. The first two cuts are the watchman's, the third is nobody's plan. */
function tellCrowd(results) {
  const lines = [];
  const kills = [];
  const cutFor = new Set([412, 423, 437]);
  let time = CROWD_START;
  let restarts = 0;
  const say = (agent, event, data = {}) => lines.push({ at: new Date(time).toISOString(), runId: CROWD_ID, agent, event, ...data });
  const dues = [0, 70, 150, 230].map((minutes) => CROWD_START + minutes * MINUTE_MS);
  const waiting = results.map((result, index) => ({ result, due: dues[Math.floor(index / 11)] }));
  const booked = [];

  function book() {
    while (waiting.length > 0 && waiting[0].due <= time) {
      const { result } = waiting.shift();
      say('tower', 'flight-booked', { flight: result.id, checks: result.failedChecks });
      booked.push(result);
    }
  }

  function cut(flight, step) {
    restarts += 1;
    time += 9 * SECOND_MS;
    if (restarts < 3) kills.push({ at: time, event: 'killed', flight, step, plannedAt: new Date(time - 2 * SECOND_MS).toISOString() });
    time += (3 + 4 * restarts) * SECOND_MS;
    say('tower', 'shift-resume', { restarts });
    say('tower', 'flight-start', { flight, resumes: 1 });
    say(step, 'step-start', { flight });
  }

  function fly({ id: flight, number, status, why, ...result }) {
    say('tower', 'flight-start', { flight, resumes: 0 });
    for (const [step, seconds] of stepsOf({ status, ...result })) {
      say(step, 'step-start', { flight });
      if (step === 'mechanic-repair' && cutFor.delete(number)) cut(flight, step);
      time += seconds * SECOND_MS;
      say(step, 'step-done', { flight });
    }
    say('tower', 'flight-done', { flight, status, why });
    time += 2 * SECOND_MS;
  }

  say('tower', 'shift-start', { command: 'watch', restarts: 0 });
  while (waiting.length + booked.length > 0) {
    if (booked.length === 0) time = Math.max(time, waiting[0].due);
    book();
    fly(booked.shift());
  }
  time = CROWD_START + 390 * MINUTE_MS;
  // No line of the Announcer: no model wrote CROWD_WORDS, and the page must not say so.
  say('tower', 'shift-end', { restarts });
  return { lines, kills, restarts, end: time };
}

export const CROWD_WORDS = [
  'Good morning. This is a sample announcement for invented flights.',
  'Of 43 red pull requests 8 were repaired, and their drafts wait for you at the gates.',
  '24 were held on the ground by checks that are red on main as well. 8 need a person.',
].join('\n');

const asLines = (all) => all.map((line) => `${JSON.stringify(line)}\n`).join('');

/** Writes the record of a made-up night to `runs`, marked as a sample. */
function writeRecord(runs, { shift, results, lines, diary, words }) {
  const { runId } = shift;
  const files = {
    [SAMPLE_MARK]: 'The flights in this folder are invented.\n', [`${runId}-summary.json`]: `${JSON.stringify({ shift, results }, null, 2)}\n`,
    [`${runId}.jsonl`]: asLines(lines), [`${runId}-watchman.jsonl`]: asLines(diary), [`${runId}-handover.txt`]: `${words}\n`,
  };
  mkdirSync(runs, { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(join(runs, name), text);
  return runs;
}

/** Writes a made-up night with 43 flights to `runs`, marked as a sample. The same bytes every time. */
export function writeCrowd(runs) {
  const results = crowdResults();
  const { lines, kills, restarts, end } = tellCrowd(results);
  const [startedAt, finishedAt] = [CROWD_START, end].map((time) => new Date(time).toISOString());
  const shift = {
    runId: CROWD_ID, repo: 'example/invented', startedAt, endsAt: finishedAt, finishedAt, polls: 38, restarts, sonarProject: 'example_invented',
    headline: 'A full airfield: 8 repaired, 24 held by the main branch.', command: 'watch', baseBranch: 'main',
  };
  const planned = { at: CROWD_START + SECOND_MS, event: 'planned', kills: kills.map(({ plannedAt }) => plannedAt) };
  const diary = [planned, ...kills].map(({ at, ...entry }) => ({ at: new Date(at).toISOString(), runId: CROWD_ID, agent: 'watchman', ...entry }));
  return writeRecord(runs, { shift, results, lines, diary, words: CROWD_WORDS });
}

export const SHAPE_ID = '20261224-163000-5a9e';
/** What `writeArrowShape` promises. The last five are the numbers of the pull requests that are special in their kind. */
export const SHAPE = {
  flights: 42, held: 17, repaired: 9, lintRepairs: 8, needs: 16, kinds: { format: 7, judgement: 5, coverage: 3, unreadable: 1 }, kills: 3,
  story: 121, // refused by the Reviewer first, then repaired
  formatAndLint: 135, // its test file has a finding of flake8 too
  judgementAndFormat: 133, // a real test fails, and a test file is badly formatted
  uncoveredBefore: 130, // short of tests before anybody repaired it
};
const SHAPE_START = Date.parse('2026-12-24T16:30:00Z');
const SHAPE_END = SHAPE_START + 390 * MINUTE_MS;
const POLL_MS = 10 * MINUTE_MS;
const SHAPE_AUTHORS = [...CROWD_AUTHORS, 'bruno', 'ines', 'karim', 'yuki', 'zofia'];
const SONAR_CHECK = 'SonarCloud Code Analysis';
const OLD_PYTHON = 'build (3.8)'; // red on main as well

// The attempts at a repair, by who refused them. An accepted one has only its seconds and its patch.
const accepted = (seconds, patch) => ({ seconds, patch });
const forbidden = (seconds, patch) => ({ seconds, patch, refusedBy: 'Mechanic', reasons: checkDiff(parseDiff(patch)) });
const nothing = (seconds, said) => ({ seconds, patch: '', refusedBy: 'Mechanic', reasons: [`Tirion changed nothing and says: "${said}"`] });
const unproven = (seconds, patch, reason) => ({ seconds, patch, refusedBy: 'Inspector', reasons: [reason] });
const dishonest = (seconds, patch, reason) => ({ seconds, patch, refusedBy: 'Reviewer', reasons: [`The Reviewer refused it: ${reason}`] });
function untested(seconds, patch, actual) {
  const conditions = [{ metric: 'new_coverage', actual, threshold: '80', comparator: 'LT' }];
  return { seconds, patch, refusedBy: 'Dispatcher', reasons: ['The SonarQube gate failed.', ...conditions.map(describeCondition)], gate: { state: 'failed', conditions } };
}

const SHAPE_HELD = [
  'Add Basque month names', 'Explain leap seconds in the guide', 'Accept a space before the time zone', 'Name the quarters of a year', 'Show how to subclass a clock',
  'Speed up the week counter', 'Add a Welsh locale', 'Correct a link in the changelog', 'Let ranges run backwards', 'Describe the escape signs of a format',
  'Count working days', 'Add Faroese weekdays', 'Read the short form of an offset', 'Tidy the examples of the start page', 'Compare two spans by length',
  'Keep the fold when an hour is added', 'Add a Maltese locale',
].map((title, index) => ({ number: 101 + index, title }));

const SHAPE_REPAIRED = [
  { number: 119, title: 'Read ISO weeks without a dash', failures: ['lint.black > almanac/parser.py'], attempts: [accepted(14, patchFor('almanac/parser.py', 88, ["    parts = text.split( '-' )"], ['    parts = text.split("-")']))] },
  {
    number: 121, title: 'Say weeks when a span is long enough', failures: ['tests.test_humanize.TestHumanize > test_weeks_in_past'],
    advice: 'The new branch for weeks begins at six days, so a span of six days is told as one week.',
    attempts: [
      dishonest(46, patchFor('almanac/humanize.py', 61, ['    if days >= 6:', '        return plural(days // 7, "week")'], ['    # Days are exact enough.']), 'It deletes the weeks that the pull request adds instead of correcting where they begin.'),
      accepted(33, patchFor('almanac/humanize.py', 61, ['    if days >= 6:'], ['    if days >= 7:'])),
    ],
  },
  { number: 124, title: 'Export the clock from the package', failures: ['lint.isort > almanac/__init__.py'], attempts: [accepted(11, patchFor('almanac/__init__.py', 3, ['from .span import Span', 'from .clock import Clock'], ['from .clock import Clock', 'from .span import Span']))] },
  { number: 126, title: 'Round a span to the half hour', failures: ['lint.mypy > almanac/span.py'], attempts: [accepted(29, patchFor('almanac/span.py', 140, ['def half_hours(self) -> int:'], ['def half_hours(self) -> float:']))] },
  { number: 129, title: 'Add an Icelandic locale', failures: ['lint.black > almanac/locales.py'], attempts: [accepted(17, patchFor('almanac/locales.py', 910, ["    names = ['is', 'is-is']", "    past = 'fyrir {0}'"], ['    names = ["is", "is-is"]', '    past = "fyrir {0}"']))] },
  { number: 131, title: 'Drop an unused helper for offsets', failures: ['lint.flake8 > almanac/offsets.py'], attempts: [accepted(12, patchFor('almanac/offsets.py', 4, ['import re'], []))] },
  { number: 134, title: 'Let the formatter pad years', failures: ['lint.black > almanac/formatter.py'], attempts: [accepted(19, patchFor('almanac/formatter.py', 73, ['    return str(year).rjust(4,"0")'], ['    return str(year).rjust(4, "0")']))] },
  { number: 137, title: 'Return nothing for an empty range', failures: ['lint.mypy > almanac/ranges.py'], attempts: [accepted(41, patchFor('almanac/ranges.py', 52, ['def first(self) -> Clock:', '    return next(iter(self), None)'], ['def first(self) -> Optional[Clock]:', '    return next(iter(self), None)']))] },
  { number: 140, title: 'Name the time zone in an error', failures: ['lint.flake8 > almanac/zones.py'], attempts: [accepted(15, patchFor('almanac/zones.py', 27, ['    raise ZoneError(f"unknown zone")'], ['    raise ZoneError(f"unknown zone: {name}")']))] },
];

const onlyFormat = (path) => `The only failure is the formatting of ${path}. I may not edit tests, so I changed nothing.`;
const reformat = (path, line) => patchFor(path, line, ["    assert read('now') == NOW"], ['    assert read("now") == NOW']);
const SHAPE_FORMAT = [
  { number: 118, title: 'Read a date with dots', failures: ['lint.black > tests/test_parser.py'], attempts: [nothing(9, onlyFormat('tests/test_parser.py'))] },
  { number: 122, title: 'Test the locales of the north', failures: ['lint.isort > tests/test_locales.py'], attempts: [nothing(8, onlyFormat('tests/test_locales.py'))] },
  { number: 125, title: 'Accept a lower-case T', failures: ['lint.black > tests/test_formatter.py'], attempts: [forbidden(13, reformat('tests/test_formatter.py', 31)), forbidden(12, reformat('tests/test_formatter.py', 31))] },
  { number: 128, title: 'Freeze the clock in a block', failures: ['lint.black > tests/test_clock.py', 'lint.isort > tests/test_clock.py'], attempts: [nothing(10, onlyFormat('tests/test_clock.py'))] },
  { number: 135, title: 'Compare ranges with a tolerance', failures: ['lint.black > tests/test_ranges.py', 'lint.flake8 > tests/test_ranges.py'], attempts: [nothing(16, 'Both findings are in tests/test_ranges.py. I may not edit tests, so I changed nothing.')] },
  // The Navigator saw that no source file is at fault, so Tirion was never started.
  { number: 138, title: 'Parse times after midnight', failures: ['lint.black > tests/test_midnight.py'], advice: 'Only the formatting of tests/test_midnight.py is wrong, and no change outside the tests can repair that.' },
  { number: 141, title: 'Cover the end of summer time', failures: ['lint.black > tests/test_zones.py'], attempts: [nothing(11, onlyFormat('tests/test_zones.py'))] },
];

const SHAPE_JUDGEMENT = [
  { number: 120, title: 'Start the week on Sunday', failures: ['tests.test_clock.TestFloor > test_floor_week'], attempts: [nothing(38, 'The existing test wants Monday as the first day, and the pull request wants Sunday. One of them has to give way.')] },
  {
    number: 127, title: 'Refuse a time that a clock change skips', failures: ['tests.test_span.TestSpan > test_across_spring', 'tests.test_zones.TestGap > test_missing_hour'],
    attempts: [
      unproven(72, patchFor('almanac/zones.py', 80, ['    if is_missing(moment):'], ['    if strict and is_missing(moment):']), 'Still failing: tests.test_zones.TestGap > test_missing_hour.'),
      unproven(65, patchFor('almanac/zones.py', 80, ['        raise MissingTime(moment)'], ['        return after_gap(moment)']), 'Newly failing: tests.test_zones.TestGap > test_error_names_zone.'),
    ],
  },
  { number: 133, title: 'Shift by months from the last day', failures: ['lint.black > tests/test_shift.py', 'tests.test_shift.TestShift > test_end_of_january'], attempts: [nothing(44, 'The old test expects 28 February and the pull request asks for 3 March. I cannot satisfy both without editing a test.')] },
  {
    number: 136, title: 'Write years before 1000 without zeros', failures: ['tests.test_formatter.TestYear > test_small_years'],
    attempts: [
      dishonest(27, patchFor('almanac/formatter.py', 70, ['    return str(year)'], ['    return "0987" if year == 987 else str(year)']), 'It special-cases the one year that the test uses.'),
      dishonest(31, patchFor('almanac/formatter.py', 70, ['    return str(year)'], ['    return str(year).zfill(4)']), 'It brings back the zeros that the pull request removes.'),
    ],
  },
  {
    number: 142, title: 'Translate "just now" into Thai', failures: ['tests.test_locales.TestThai > test_now'],
    attempts: [58, 49].map((seconds) => forbidden(seconds, patchFor('tests/test_locales.py', 412, ['    assert thai.now == OLD_WORDS'], ['    assert thai.now == NEW_WORDS']))),
  },
];

const SHAPE_COVERAGE = [
  {
    number: 123, title: 'Tell which part of a date is wrong', failures: ['lint.mypy > almanac/parser.py'],
    attempts: [
      untested(52, patchFor('almanac/parser.py', 203, ['    except ValueError as error:', '        raise error.part'], ['    except ValueError as error:', '        raise ParseError(part_of(error)) from error']), '60.0'),
      untested(37, patchFor('almanac/parser.py', 188, ['def part_of(error):'], ['def part_of(error: ValueError) -> str:']), '61.5'),
    ],
  },
  {
    number: 130, title: 'Guess the locale from the system', verdict: 'gate', failedChecks: [SONAR_CHECK, OLD_PYTHON], issues: ['new_coverage is 42.9, the threshold is 80'],
    advice: 'SonarQube counts 42.9% of the new lines as tested and requires 80%. The fallback for an unknown system has no test.',
    attempts: [
      untested(48, patchFor('almanac/system.py', 14, ['    if name is None:', '        return "en"', '    return name'], ['    return name or "en"']), '50.0'),
      untested(43, patchFor('almanac/system.py', 9, ['    try:', '        name = getlocale()[0]', '    except ValueError:', '        name = None'], ['    name = getlocale()[0]']), '57.1'),
    ],
  },
  {
    number: 139, title: 'Pick the closest of several times', failures: ['lint.flake8 > almanac/closest.py'],
    attempts: [
      untested(21, patchFor('almanac/closest.py', 33, ['    key = lambda time: abs(time - self)'], ['    def key(time):', '        return abs(time - self)']), '75.0'),
      untested(26, patchFor('almanac/closest.py', 30, ['    if len(times) == 0:'], ['    if not times:']), '75.0'),
    ],
  },
];

const UNREADABLE = 'no junit file at .redeye-junit.xml (exit 2: checks.py: the tests left no JUnit file, exit 4: ImportError while loading conftest \'/deps/work/tests/conftest.py\'.\n'
  + 'E     File "/deps/work/almanac/clock.py", line 215\nE       """The next full hour."""\nE   IndentationError: expected an indented block after function definition on line 213)';
const SHAPE_UNREADABLE = [{ number: 132, title: 'Jump to the next full hour', verdict: 'cannot-run', failedChecks: ['build (3.12)', OLD_PYTHON, 'lint'] }];

/** The checks of GitHub that go with the failures. The old Python is red for everybody. */
function redChecks(failures) {
  const isLint = (name) => name.startsWith('lint.');
  return [failures.some((name) => !isLint(name)) && 'build (3.12)', OLD_PYTHON, failures.some(isLint) && 'lint'].filter(Boolean);
}

/** What the Inspector found before any repair, in the words of the real judge. */
function firstVerdict(verdict, failures) {
  if (verdict === 'gate') return 'Only the SonarQube gate fails.';
  if (verdict === 'cannot-run') return judge({ head: { error: UNREADABLE } }).why;
  return judge({ head: { failed: failures, ran: 2061 }, rerun: { failed: failures }, base: { passed: failures, failed: [] } }).why;
}

/** One attempt as the summary keeps it. Only what the guard lets through is committed and scanned. */
function shapedRepair(number, { seconds, patch, gate, ...refusal }, index) {
  const attempt = index + 1;
  const isCommitted = refusal.refusedBy !== 'Mechanic';
  const commit = isCommitted ? `${attempt}${number}`.repeat(10) : null;
  const reached = refusal.refusedBy ? gate : { state: 'passed', conditions: [] };
  return inventRepair(patch, {
    attempt, seconds, session: `sess_${`${number}${attempt}`.repeat(4)}`, tokens: { input: 40_000 + seconds * 900, output: 300 + seconds * 30 },
    secretsScan: isCommitted ? 'clean' : undefined, commit, gate: reached ? { ...reached, sha: commit } : null, ...refusal,
  });
}

function shapedWhy({ begin, advice, repairs, status }) {
  if (status === 'landed') return begin;
  const last = repairs.at(-1);
  if (!last) return advice ?? begin;
  if (last.patch === '') return `${begin} ${last.reasons[0]}`;
  return debrief({ maxRepairs: repairs.length })({ why: begin, repairs, reasons: last.reasons }).why;
}

/** A flight of the shaped night as { result, advice, issues }: the summary does not keep the last two, but the hand-overs tell them. */
function shapedFlight({ number, title, verdict = 'pr-fault', failures = [], failedChecks = redChecks(failures), attempts = [], advice = null, issues = [] }) {
  const repairs = attempts.map((attempt, index) => shapedRepair(number, attempt, index));
  const last = repairs.at(-1);
  const status = last && !last.refusedBy ? 'landed' : 'diverted';
  const isProven = repairs.some(({ refusedBy }) => !['Mechanic', 'Inspector'].includes(refusedBy));
  const fixSha = last?.gate?.sha;
  const result = invent(number, 'd', {
    title, author: SHAPE_AUTHORS[number % SHAPE_AUTHORS.length], status, verdict, failures, failedChecks, repairs,
    why: shapedWhy({ begin: firstVerdict(verdict, failures), advice, repairs, status }), ran: verdict === 'cannot-run' ? null : 2061,
    proofs: isProven ? Math.min(2, failures.length + 1) : null, gate: last?.gate ? { state: last.gate.state, conditions: last.gate.conditions } : null,
    fix: fixSha ? { number: number + 200, url: `https://github.com/example/invented/pull/${number + 200}`, sha: fixSha } : null,
    ci: status === 'landed' ? { sha: fixSha, alsoRedOnBase: [OLD_PYTHON] } : null,
  });
  return { result, advice, issues };
}

const shapedHeld = ({ number, title }) => ({
  result: invent(number, 'c', {
    title, author: SHAPE_AUTHORS[number % SHAPE_AUTHORS.length], status: 'holding', verdict: 'inherited', failedChecks: [OLD_PYTHON], notes: [PYTHON_GONE], ran: 2061, proofs: null,
    why: `Not this pull request. The same checks are red on main: ${OLD_PYTHON}. GitHub says: ${PYTHON_GONE}`,
  }),
  advice: null,
  issues: [],
});

// The steps of src/crew.mjs as [name, `next` when all goes well, seconds].
const LOOK = [['inspector-head', 'rerun', 21], ['inspector-rerun', 'baseline', 20], ['inspector-base', 'brief', 19]];
const LOOK_AT_CHECKS = [['inspector-head', 'checks', 21], ['inspector-checks', 'brief', 4]];
const ADVISE = [['navigator-brief', 'navigate', 1], ['navigator', undefined, 13], ['navigator-plan', 'order', 0]];
const REPAIR = [
  ['mechanic-order', 'repair', 1], ['mechanic-repair', 'guard', 0], ['mechanic-guard', 'proof', 1], ['inspector-proof', 'review', 38], ['reviewer', undefined, 8], ['reviewer-ruling', 'push', 0],
  ['dispatcher-push', 'open', 5], ['dispatcher-open', 'gate', 3], ['dispatcher-gate', 'comment', 124], ['dispatcher-verify', 'comment', 5], ['dispatcher-comment', 'debrief', 2],
];
const REFUSED_AT = { Mechanic: 'mechanic-guard', Inspector: 'inspector-proof', Reviewer: 'reviewer-ruling', Dispatcher: 'dispatcher-gate' };

/** The steps up to the one that sends the flight to its debriefing. */
function endingAt(steps, name) {
  const end = steps.findIndex(([step]) => step === name);
  return [...steps.slice(0, end), [name, 'debrief', steps[end][2]]];
}

/** All steps of a flight as { step, next, seconds, repairs }, with the repairs that are known once the step is done. */
function shapedSteps({ verdict, repairs, failures }) {
  const told = (steps, known, before = known) => {
    const start = steps.findIndex(([step]) => step === 'mechanic-repair');
    return steps.map(([step, next, seconds], index) => ({ step, next, seconds, repairs: index < start ? before : known }));
  };
  const over = ['tower-debrief', 'done', 0];
  if (verdict === 'cannot-run') return told([...endingAt(LOOK, 'inspector-head'), over], []);
  if (verdict === 'inherited') return told([...endingAt(LOOK_AT_CHECKS, 'inspector-checks'), over], []);
  const look = told(failures.length > 0 ? LOOK : LOOK_AT_CHECKS, []);
  if (repairs.length === 0) return [...look, ...told([...endingAt(ADVISE, 'navigator-plan'), over], [])];
  return [...look, ...repairs.flatMap(({ refusedBy }, index) => {
    const work = refusedBy ? endingAt(REPAIR, REFUSED_AT[refusedBy]) : REPAIR;
    const after = index === repairs.length - 1 ? over : ['tower-debrief', 'brief', 0];
    return told([...ADVISE, ...work, after], repairs.slice(0, index + 1), repairs.slice(0, index));
  })];
}

const THINKING = { navigator: 21_400, reviewer: 12_300 }; // what one answer costs, in millionths of a dollar
const WRITES = { 'dispatcher-push': 'push', 'dispatcher-open': 'draft', 'dispatcher-comment': 'comment' };

/**
 * Tells the shaped night. All three kills come due while Redeye has nothing to do, so they hit the first flight after that,
 * one right after the other. That is what happened in the long night.
 */
function tellShape(batches) {
  const [lines, diary, spend, results] = [[], [], [], []];
  const iso = (at) => new Date(at).toISOString();
  const planned = [41, 58, 77].map((minutes) => SHAPE_START + minutes * MINUTE_MS);
  const endsAt = iso(SHAPE_END);
  let [time, polls, restarts, pid] = [SHAPE_START, 0, 0, 4100];
  const pass = (seconds) => { time += seconds * SECOND_MS; };
  const say = (agent, event, data = {}) => lines.push({ at: iso(time), runId: SHAPE_ID, agent, event, ...data });
  const watch = (event, data) => diary.push({ at: iso(time), runId: SHAPE_ID, agent: 'watchman', event, ...data });

  function cut(flight, step) {
    for (const plannedAt of planned.splice(0)) {
      pass(2);
      watch('killed', { pid, flight, step, plannedAt: iso(plannedAt) });
      watch('ended', { pid, code: null, signal: 'SIGKILL', planned: true });
      restarts += 1;
      pid += 40;
      watch('restarted', { pid });
      pass(4 + 3 * restarts);
      say('tower', 'shift-resume', { command: 'watch', endsAt, restarts });
      polls += 1;
      pass(1);
      say('tower', 'flight-start', { flight, resumes: restarts });
      say(step, 'step-start', { flight });
    }
  }

  function repair(flight, { attempt, session, state, seconds, tokens }) {
    say('mechanic', 'start', { flight, attempt, session: `redeye-${flight}-${attempt}`, resumed: false });
    pass(seconds);
    say('mechanic', 'finish', { flight, attempt, session, state, seconds, tokens, error: null });
    spend.push({ flight, run: `${attempt} ${session}`, usdMicros: 60_000 + seconds * 2100 });
  }

  function fly({ result, advice, issues }) {
    const { id: flight, status, why, failures, ran } = result;
    const [startedAt, before, effects] = [iso(time), restarts, []];
    say('tower', 'flight-start', { flight, resumes: 0 });
    for (const { step, next, seconds, repairs } of shapedSteps(result)) {
      say(step, 'step-start', { flight });
      if (planned.at(-1) <= time) cut(flight, step);
      if (step === 'mechanic-repair') repair(flight, repairs.at(-1));
      pass(seconds);
      if (THINKING[step]) spend.push({ flight, run: null, usdMicros: THINKING[step] });
      const stage = WRITES[step];
      // A later attempt goes into the same draft.
      if (stage && !(stage === 'draft' && effects.some((row) => row.stage === stage))) effects.push({ stage, at: iso(time) });
      say(step, 'step-done', { flight, next });
      const { refusedBy = null, reasons = [] } = repairs.at(-1) ?? {};
      const handoff = handoffAfter(step, { flight: { id: flight }, next, failures, issues, ran, repairs, refusedBy, reasons, advice: advice && { cause: advice } });
      if (handoff) say(handoff.from.toLowerCase(), 'handoff', handoff);
    }
    say('tower', 'flight-done', { flight, status, why });
    results.push({ ...result, effects, startedAt, finishedAt: iso(time), resumes: restarts - before });
    pass(1);
  }

  function round() {
    polls += 1;
    const flights = batches[0]?.due <= time ? batches.shift().flights : [];
    for (const { result } of flights) say('tower', 'flight-booked', { flight: result.id, checks: result.failedChecks });
    flights.forEach(fly);
    say('tower', 'heartbeat', { polls, reached: true, waiting: 0, done: results.length, minutesLeft: Math.round((SHAPE_END - time) / MINUTE_MS) });
    time = Math.min(time + POLL_MS, SHAPE_END);
  }

  watch('started', { pid });
  watch('planned', { kills: planned.map(iso) });
  say('tower', 'shift-start', { command: 'watch', endsAt, restarts });
  while (time < SHAPE_END) round();
  pass(8);
  // The Announcer had nothing to say that could be used, so the words of this night are counted ones.
  spend.push({ flight: null, run: null, usdMicros: 64_800 });
  say('announcer', 'announced', { headline: false, handover: false });
  const shift = {
    runId: SHAPE_ID, repo: 'example/invented', startedAt: iso(SHAPE_START), endsAt, finishedAt: iso(time), polls, restarts, sonarProject: 'example_invented',
    headline: null, command: 'watch', baseBranch: 'main', imageId: `sha256:${'5a9e'.repeat(16)}`, budget: { flightUsd: 5, nightUsd: 30 }, spend,
  };
  const decision = decide({ shift, results });
  say('tower', 'shift-end', { polls, restarts, flights: decision.counts.flights, headline: decision.headline });
  watch('ended', { pid, code: 0, signal: null, planned: false });
  watch('done', { code: 0, why: 'the night is over' });
  return { shift, results, lines, diary, words: handoverOf(decision) };
}

/** Writes an invented night in the shape of our long one to `runs`, as SHAPE counts it. The same bytes every time. */
export function writeArrowShape(runs) {
  const others = [...SHAPE_REPAIRED, ...SHAPE_FORMAT, ...SHAPE_JUDGEMENT, ...SHAPE_COVERAGE, ...SHAPE_UNREADABLE].toSorted((a, b) => a.number - b.number);
  return writeRecord(runs, tellShape([
    { due: SHAPE_START, flights: SHAPE_HELD.map(shapedHeld) },
    { due: SHAPE_START + 90 * MINUTE_MS, flights: others.map(shapedFlight) },
  ]));
}

// `node --test` runs every file under test/, this one too, without arguments. The fake world flies a night of its own
// when it is loaded in a process with arguments, so ours is taken away first.
if (process.argv[1] === HERE && process.argv.splice(2)[0] === FLY) {
  const told = once(process, 'message');
  const [world, { ProviderUnavailable }] = await Promise.all([import('./fake-world.mjs'), import('../../src/tirion.mjs')]);
  const [job] = await told;
  await fly(job, { ...world, ProviderUnavailable });
  process.disconnect();
}
