// Nights that Redeye really flew, through an invented world. `makeSampleNights(folder)` writes them to <folder>/runs.
// The log is the true one of `runShift`; the flights and how long things take are made up.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { SAMPLE_MARK } from '../../nightdesk/nights.mjs';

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

// `node --test` runs every file under test/, this one too, without arguments. The fake world flies a night of its own
// when it is loaded in a process with arguments, so ours is taken away first.
if (process.argv[1] === HERE && process.argv.splice(2)[0] === FLY) {
  const told = once(process, 'message');
  const [world, { ProviderUnavailable }] = await Promise.all([import('./fake-world.mjs'), import('../../src/tirion.mjs')]);
  const [job] = await told;
  await fly(job, { ...world, ProviderUnavailable });
  process.disconnect();
}
