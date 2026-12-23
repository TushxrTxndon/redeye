import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { speak as speakAloud } from '../nightdesk/voice.mjs';
import { createAnnouncer } from './announcer.mjs';
import { renderBoard } from './board.mjs';
import { createBudget } from './budget.mjs';
import { createCrew } from './crew.mjs';
import { decide, handoverOf, needsYou } from './decisions.mjs';
import { writeAtomic } from './files.mjs';
import { createEffects } from './effects.mjs';
import { Unreachable } from './flight.mjs';
import { createLessons } from './lessons.mjs';
import { createLog, readEvents } from './log.mjs';
import { morningMessage, postMorning } from './notify.mjs';
import { SandboxUnavailable } from './sandbox.mjs';
import { createState, lockState } from './state.mjs';
import { ProviderUnavailable } from './tirion.mjs';
import { createTrace } from './trace.mjs';

const MINUTE_MS = 60_000;
// A push that is refused looks like a network fault at first, so patience has an end.
const MAX_FAILURES = 6;

function toResult(entry, file, { status, why, now, effects }) {
  const { id, number, title, url, author, sha, failedChecks } = entry.flight;
  const { verdict, failures, base, ran, repairs, fix, gate, notes, ci, stillRed, proofs } = file;
  const finishedAt = new Date(now).toISOString();
  return {
    id, number, title, url, author, sha, status, verdict, why, failures, failedChecks, base, ran, repairs, fix, gate,
    notes, ci, stillRed, proofs, effects, startedAt: entry.startedAt ?? finishedAt, finishedAt, resumes: entry.resumes,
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

/** Speaks the handover and tells Discord, each only when it is set up. Neither can fail the shift. */
async function tellMorning({ config, runId, decision, handover, scrub, speak, post, log }) {
  const { voice, discord, reportUrl = null } = config;
  const told = {};
  if (voice) told.voice = await speak({ text: handover, out: join(config.runsDir, `${runId}-handover.wav`) });
  if (discord?.webhook) {
    const { headline, stops, actions } = decision;
    const message = morningMessage({ scrub, headline, stops, actions: actions.filter(needsYou), reportUrl });
    told.discord = await post({ webhook: discord.webhook, message });
  }
  if (Object.keys(told).length > 0) log('tower', 'morning-told', told);
}

const isOver = (shift, now) => now >= Date.parse(shift.endsAt);

function createTower({ config, state, crew, lessons, announce, tell, scrub, github, log, report, pr, now, sleep, effects }) {
  const { trustedAuthors, sandbox, only = null } = config.target;
  const isChosen = (number) => only === null || only.includes(number);
  // Without a container the PR's code runs as us.
  const isTrusted = ({ author }) => sandbox === 'docker' || trustedAuthors.includes(author);
  const minutesLeft = () => Math.max(0, Math.round((Date.parse(state.shift.endsAt) - now()) / MINUTE_MS));

  async function finish(entry, status, why, file = crew.progress(entry.flight)) {
    // First, because nobody comes back to a flight that is finished. Killed in between, it is saved again.
    await lessons.remember(entry.flight, file, { status, why });
    state.finish(entry, toResult(entry, file, { status, why, now: now(), effects: effects.rowsOf(entry.flight) }));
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
    const wanted = flights.filter(({ number }) => isChosen(number) && (pr === null || number === pr));
    await book(wanted);
    if (pr !== null && wanted.length === 0) {
      log('tower', 'nothing-to-do', { pr, why: isChosen(pr) ? 'it is not an open red PR' : 'target.only does not name it' });
    }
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
    const { runId, polls, restarts } = state.shift;
    const finishedAt = new Date(now()).toISOString();
    const decision = decide(scrub({ shift: { ...state.shift, finishedAt }, results: state.results() }));
    // A model that is told of no flights would call a night quiet that nobody saw.
    const said = polls > 0 ? await announce(state.results()) : {};
    const handover = said.handover ?? handoverOf(decision);
    writeAtomic(join(config.runsDir, `${runId}-handover.txt`), `${handover}\n`);
    // The Announcer's own words. The headline of the report is always the counted one.
    state.shift.headline = said.headline ?? null;
    state.close(now());
    report();
    log('tower', 'shift-end', { polls, restarts, flights: decision.counts.flights, headline: decision.headline });
    // Last, so that a kill in between costs a message and never sends it twice.
    await tell({ runId, decision, handover });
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
 * With `goOn` it starts no shift of its own: it goes on with the open one, or closes it when its hours are over.
 * `imageId` names the Docker image that the tests run in, or is null when there is none.
 * `connect({ shiftDir, log })` builds the outside world: github, git, sonar, runTests, mechanic and thinker.
 * `speak` and `post` are used only if the config has a voice or a Discord address.
 */
export async function runShift({
  config, command, pr = null, goOn = false, imageId = null, scrub, connect, echo = false, now = Date.now, sleep = delay,
  speak = speakAloud, post = postMorning,
}) {
  const stateDir = resolve(config.stateDir);
  const release = lockState(stateDir);
  try {
    const state = createState(stateDir);
    refuseForeignShift(state, command, now());
    if (goOn && !state.shift) throw new Error('there is no shift to go on with: run "watch" to start one');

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
        const effects = createEffects({ stateDir, runId: state.shift.runId, log, now });
        const traceOf = createTrace({ dir: config.runsDir, runId: state.shift.runId, scrub, log });
        const budget = createBudget({ limits: state.shift.budget, rows: state.shift.spend, save: state.save, log });
        const crew = createCrew({
          config, scrub, stateDir, shiftDir, imageId, log, readLog, effects, traceOf, budget, recall: lessons.recall, ...world,
        });
        const say = createAnnouncer({ shiftDir, thinker: budget.counted(world.thinker), log, trace: traceOf() });
        const announce = async (results) => scrub(await say(scrub(results)));
        const report = () => writeReport({ config, state, scrub, now: now() });
        const tell = (morning) => tellMorning({ config, scrub, speak, post, log, ...morning });
        const tower = createTower({ config, state, crew, lessons, announce, tell, scrub, github: world.github, log, report, pr, now, sleep, effects });
        return await work({ log, report, tower });
      } finally {
        await world.mechanic.dispose();
      }
    };

    if (state.isOpen && (state.command !== command || isOver(state.shift, now()))) await withCrew(({ tower }) => tower.close());
    // Killed right after the shift was closed, it may have left an older report.
    if (goOn && !state.isOpen) return { reached: true, report: writeReport({ config, state, scrub, now: now() }) };
    const resumed = state.isOpen;
    if (resumed) state.resume({ imageId, budget: config.budget, only: config.target.only ?? null });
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
