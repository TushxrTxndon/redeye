// Nights that Redeye really flew, through an invented world. `makeSampleNights(folder)` writes them to <folder>/runs.
// The log is the true one of `runShift`; the flights and how long things take are made up.
// `writeCrowd(runs)` is different: nobody flew that night. Its record is written here, line by line, to fill the page.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { SAMPLE_MARK } from '../../nightdesk/nights.mjs';
import { parseDiff } from '../../src/guards.mjs';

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

/** Writes a made-up night with 43 flights to `runs`, marked as a sample. The same bytes every time. */
export function writeCrowd(runs) {
  mkdirSync(runs, { recursive: true });
  const results = crowdResults();
  const { lines, kills, restarts, end } = tellCrowd(results);
  const [startedAt, finishedAt] = [CROWD_START, end].map((time) => new Date(time).toISOString());
  const shift = {
    runId: CROWD_ID, repo: 'example/invented', startedAt, endsAt: finishedAt, finishedAt, polls: 38, restarts, sonarProject: 'example_invented',
    headline: 'A full airfield: 8 repaired, 24 held by the main branch.', command: 'watch', baseBranch: 'main',
  };
  const planned = { at: CROWD_START + SECOND_MS, event: 'planned', kills: kills.map(({ plannedAt }) => plannedAt) };
  const diary = [planned, ...kills].map(({ at, ...entry }) => ({ at: new Date(at).toISOString(), runId: CROWD_ID, agent: 'watchman', ...entry }));
  const asLines = (all) => all.map((line) => `${JSON.stringify(line)}\n`).join('');
  const files = {
    [SAMPLE_MARK]: 'The flights in this folder are invented.\n', [`${CROWD_ID}-summary.json`]: `${JSON.stringify({ shift, results }, null, 2)}\n`,
    [`${CROWD_ID}.jsonl`]: asLines(lines), [`${CROWD_ID}-watchman.jsonl`]: asLines(diary), [`${CROWD_ID}-handover.txt`]: `${CROWD_WORDS}\n`,
  };
  for (const [name, text] of Object.entries(files)) writeFileSync(join(runs, name), text);
  return runs;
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
