import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createAnnouncer } from './announcer.mjs';
import { renderBoard } from './board.mjs';
import { createCrew } from './crew.mjs';
import { writeAtomic } from './files.mjs';
import { Unreachable } from './flight.mjs';
import { createLessons } from './lessons.mjs';
import { createLog, readEvents } from './log.mjs';
import { SandboxUnavailable } from './sandbox.mjs';
import { createState, lockState } from './state.mjs';
import { ProviderUnavailable } from './tirion.mjs';

const MINUTE_MS = 60_000;
// A push that is refused looks like a network fault at first, so patience has an end.
const MAX_FAILURES = 6;

function toResult(entry, file, { status, why, now }) {
  const { id, number, title, url, author, sha, failedChecks } = entry.flight;
  const { verdict, failures, base, ran, repairs, fix, gate, notes, ci, stillRed, effects } = file;
  const finishedAt = new Date(now).toISOString();
  return {
    id, number, title, url, author, sha, status, verdict, why, failures, failedChecks, base, ran, repairs, fix, gate,
    notes, ci, stillRed, effects, startedAt: entry.startedAt ?? finishedAt, finishedAt, resumes: entry.resumes,
  };
}

/** Writes the report from saved state, whole each time, so it is never older than the last flight. */
export function writeReport({ config, state, scrub, now }) {
  const { shift } = state;
  const facts = scrub({ shift, results: state.results() });
  const { html, markdown } = renderBoard({ ...facts, now: new Date(now) });
  const path = (ending) => join(config.runsDir, `${shift.runId}${ending}`);
  writeAtomic(path('-report.html'), html);
  writeAtomic(path('-report.md'), markdown);
  writeAtomic(path('-summary.json'), `${JSON.stringify(facts, null, 2)}\n`);
  return path('-report.html');
}

const isOver = (shift, now) => now >= Date.parse(shift.endsAt);

function createTower({ config, state, crew, lessons, announce, github, log, report, pr, now, sleep }) {
  const { trustedAuthors, sandbox } = config.target;
  // Without a container the PR's code runs as us.
  const isTrusted = ({ author }) => sandbox === 'docker' || trustedAuthors.includes(author);
  const minutesLeft = () => Math.max(0, Math.round((Date.parse(state.shift.endsAt) - now()) / MINUTE_MS));

  async function finish(entry, status, why, file = crew.progress(entry.flight)) {
    // First, because nobody comes back to a flight that is finished. Killed in between, it is saved again.
    await lessons.remember(entry.flight, file, { status, why });
    state.finish(entry, toResult(entry, file, { status, why, now: now() }));
    log('tower', 'flight-done', { flight: entry.flight.id, status, why });
    report();
    await crew.clearTrees(entry.flight);
  }

  async function book(flights) {
    for (const flight of flights) {
      const outdated = state.pending().find((entry) => entry.flight.number === flight.number && entry.flight.id !== flight.id);
      if (outdated) await finish(outdated, 'rebooked', 'The author pushed a new commit.');
      if (state.book(flight)) log('tower', 'flight-booked', { flight: flight.id, checks: flight.failedChecks });
    }
  }

  /** Resolves to whether GitHub answered. */
  async function poll() {
    let flights;
    try {
      flights = await github.listFlights();
    } catch (error) {
      log('tower', 'poll-failed', { error });
      return false;
    }
    state.shift.polls += 1;
    state.save();
    const wanted = flights.filter(({ number }) => pr === null || number === pr);
    await book(wanted);
    if (pr !== null && wanted.length === 0) log('tower', 'nothing-to-do', { pr, why: 'it is not an open red PR' });
    return true;
  }

  async function handleTrouble(entry, error) {
    const flight = entry.flight.id;
    if (error instanceof ProviderUnavailable || error instanceof SandboxUnavailable) {
      log('tower', 'flight-waits', { flight, error });
      return;
    }
    if (error instanceof Unreachable && entry.failures + 1 < MAX_FAILURES) {
      entry.failures += 1;
      state.save();
      log('tower', 'flight-waits', { flight, failures: entry.failures, error });
      return;
    }
    log('tower', 'flight-failed', { flight, error });
    await finish(entry, 'diverted', `Redeye could not go on: ${error.message}`);
  }

  async function handle(entry) {
    if (!isTrusted(entry.flight)) {
      await finish(entry, 'diverted', 'The author is not in trustedAuthors, and the tests would run outside a container.');
      return;
    }
    if (entry.startedAt) entry.resumes += 1;
    else entry.startedAt = new Date(now()).toISOString();
    state.save();
    log('tower', 'flight-start', { flight: entry.flight.id, resumes: entry.resumes });
    try {
      const file = await crew.fly(entry.flight);
      await finish(entry, file.status, file.why, file);
    } catch (error) {
      await handleTrouble(entry, error);
    }
  }

  async function round() {
    const reached = await poll();
    for (const entry of state.pending()) {
      if (isOver(state.shift, now())) break;
      await handle(entry);
    }
    log('tower', 'heartbeat', {
      polls: state.shift.polls, reached, waiting: state.pending().length, done: state.results().length, minutesLeft: minutesLeft(),
    });
    report();
    return reached;
  }

  async function close() {
    for (const entry of state.pending()) {
      await finish(entry, 'diverted', 'The shift ended before this flight did.');
    }
    const { headline, handover } = await announce(state.results());
    if (handover) writeAtomic(join(config.runsDir, `${state.shift.runId}-handover.txt`), `${handover}\n`);
    // Without one the board counts a headline itself.
    state.shift.headline = headline;
    state.close(now());
    report();
    log('tower', 'shift-end', { polls: state.shift.polls, restarts: state.shift.restarts, flights: state.results().length, headline });
  }

  async function watch() {
    while (!isOver(state.shift, now())) {
      await round();
      const left = Date.parse(state.shift.endsAt) - now();
      if (left > 0) await sleep(Math.min(config.pollMinutes * MINUTE_MS, left));
    }
    await close();
  }

  /** Leaves the shift open while a flight has to wait, so that the same command goes on with it. */
  async function once() {
    const reached = await round();
    if (reached && state.pending().length === 0) await close();
    return reached;
  }

  return { watch, once, close };
}

/** A watch that was stopped is worth hours, so only `watch` itself may go on with it. */
function refuseForeignShift(state, command, now) {
  const foreign = state.isOpen && state.command !== command && state.command === 'watch';
  if (foreign && !isOver(state.shift, now)) {
    throw new Error(`a watch shift is open until ${state.shift.endsAt}: run "watch" to go on with it`);
  }
}

/**
 * Runs `watch`, `once` or `once --pr`, going on with the shift of the same command if it was cut off.
 * `imageId` names the Docker image that the tests run in, or is null when there is none.
 * `connect({ shiftDir, log })` builds the outside world: github, git, sonar, runTests, mechanic and thinker.
 */
export async function runShift({
  config, command, pr = null, imageId = null, scrub, connect, echo = false, now = Date.now, sleep = delay,
}) {
  const stateDir = resolve(config.stateDir);
  const release = lockState(stateDir);
  try {
    const state = createState(stateDir);
    refuseForeignShift(state, command, now());

    /** One crew at a time: Omega allows a process only one supervisor with the Mechanic's id. */
    const withCrew = async (work) => {
      const shiftDir = join(stateDir, 'shifts', state.shift.runId);
      const write = createLog({ dir: config.runsDir, runId: state.shift.runId, now: () => new Date(now()), echo });
      const log = (agent, event, data = {}) => write(agent, event, scrub(data));
      const world = connect({ shiftDir, log });
      try {
        // Before any checkout is touched: a Tirion that outlived a killed run may still be editing one.
        await world.mechanic.ready;
        const lessons = createLessons({ stateDir, repo: config.target.repo, scrub, log });
        const readLog = () => readEvents(join(config.runsDir, `${state.shift.runId}.jsonl`));
        const crew = createCrew({ config, stateDir, shiftDir, imageId, log, readLog, recall: lessons.recall, ...world });
        const say = createAnnouncer({ shiftDir, thinker: world.thinker, log });
        const announce = async (results) => scrub(await say(scrub(results)));
        const report = () => writeReport({ config, state, scrub, now: now() });
        const tower = createTower({ config, state, crew, lessons, announce, github: world.github, log, report, pr, now, sleep });
        return await work({ log, report, tower });
      } finally {
        await world.mechanic.dispose();
      }
    };

    if (state.isOpen && (state.command !== command || isOver(state.shift, now()))) await withCrew(({ tower }) => tower.close());
    const resumed = state.isOpen;
    if (resumed) state.resume({ imageId });
    else state.start({ config, command, imageId, now: now() });

    return await withCrew(async ({ log, report, tower }) => {
      log('tower', resumed ? 'shift-resume' : 'shift-start', { command, endsAt: state.shift.endsAt, restarts: state.shift.restarts });
      const reached = command === 'watch' ? await tower.watch() : await tower.once();
      return { reached: reached ?? true, report: report() };
    });
  } finally {
    release();
  }
}
