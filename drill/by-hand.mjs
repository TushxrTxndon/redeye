import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { readJson, writeAtomic } from '../src/files.mjs';
import { lockState } from '../src/state.mjs';
import { progressOf } from './checks.mjs';
import { findLeftovers, limits, report } from './drill.mjs';
import { launch } from './flight.mjs';
import { pathsOf, writePlan } from './folder.mjs';
import { describeKill } from './print.mjs';
import { readEnd, readRecord } from './record.mjs';
import { prepare } from './sample.mjs';

const INTERRUPTED = 130;

/** Where the next command finds the flight of this one. Redeye's own state folder is ignored by git. */
const noteIn = (home) => join(home, '.state', 'drill-by-hand.json');

/** The flight that waits to be gone on with, or null. The system may have cleaned the temp folder since. */
export function readSession(home) {
  const session = readJson(noteIn(home), null);
  return session && existsSync(session.root) ? session : null;
}

export const forgetSession = (home) => rmSync(noteIn(home), { force: true });
const save = (home, session) => writeAtomic(noteIn(home), JSON.stringify(session));

async function begin({ home, folder, realTirion, say, onLine, flyFirst }) {
  say('First a flight that nobody stops, to know how yours has to end.');
  const clean = await flyFirst(folder, { realTirion, onLine });
  const root = await prepare(folder, 'by-hand', { realTirion });
  const session = { folder, root, realTirion, clean, startedAt: clean.startedAt, stops: [], flying: null };
  save(home, session);
  return session;
}

/** Adds what is on disk after a stop. `end` is null when the window was closed, so that nobody saw it. */
function addStop(session, before, end) {
  const { pid, startedAt } = session.flying;
  const note = readEnd(session.root, pid);
  const seen = end ?? { code: note?.code ?? null, signal: null, byItself: note !== null, endedAt: null };
  const kill = {
    pid, startedAt, killedAt: seen.endedAt, code: seen.code, signal: seen.signal, byItself: seen.byItself,
    step: progressOf(before).cut[0] ?? 'between two steps', byHand: true, reached: true, tirion: false, family: [],
  };
  session.stops.push({ kill, before });
  session.flying = null;
}

function refuseSecondTerminal(root) {
  try {
    lockState(pathsOf(root).state)();
  } catch (error) {
    throw new Error('this flight is still in the air in another terminal: stop it there first', { cause: error });
  }
}

const HOW_TO_STOP = (pid) => [
  'Now it is your turn: stop this flight at any moment you like.',
  `  Press Ctrl+C, or close this window, or end process ${pid} from somewhere else.`,
  '  Then run the same command again, and it goes on with this flight: npm run drill -- --by-hand',
].join('\n');

async function flyOn(home, session, { say, onLine, slow }) {
  const { root, realTirion, stops } = session;
  writePlan(root, { slow });
  const night = launch(root, { ...limits(realTirion), onLine });
  session.flying = { pid: night.pid, startedAt: new Date().toISOString() };
  if (stops.length > 0) stops.at(-1).restartPid = night.pid;
  save(home, session);
  say(HOW_TO_STOP(night.pid));
  // Ctrl+C reaches both of us. The flight has to end on its own terms, and we stay to see it.
  const stay = () => {};
  process.on('SIGINT', stay);
  try {
    return await night.ended;
  } finally {
    process.removeListener('SIGINT', stay);
  }
}

async function judge({ root, stops, clean }, final, lastFlight) {
  const leftovers = await findLeftovers(root);
  return stops.map(({ kill, before, restartPid }, index) => {
    const following = stops[index + 1];
    const restart = following
      ? { pid: restartPid, startedAt: following.kill.startedAt, endedAt: following.kill.killedAt, lastWords: '' }
      : lastFlight;
    return report({ kill, restart, before, next: following?.before ?? final, final, clean, leftovers });
  });
}

/**
 * Flies one slow flight that a person stops, or goes on with it.
 * Resolves to `{ session, kills }`, where `kills` is null as long as the flight has been stopped and waits for the next command.
 */
export async function flyByHand({ home, newFolder, realTirion, say, onLine, flyFirst, slow }) {
  const session = readSession(home) ?? await begin({ home, folder: newFolder(), realTirion, say, onLine, flyFirst });
  let record = await readRecord(session.root);
  let lastFlight = { ...session.flying, endedAt: null, lastWords: '' };
  if (session.flying) {
    refuseSecondTerminal(session.root);
    if (record.status === null) addStop(session, record, null);
  }
  if (record.status === null) {
    if (session.stops.length > 0) say(`Going on with the flight that was stopped at ${session.stops.at(-1).kill.step}.`);
    lastFlight = await flyOn(home, session, { say, onLine, slow });
    record = await readRecord(session.root);
    const failed = lastFlight.byItself && lastFlight.code !== INTERRUPTED;
    if (record.status === null && !failed) {
      addStop(session, record, lastFlight);
      save(home, session);
      say(`Stopped at ${session.stops.at(-1).kill.step}. Run the same command again to go on: npm run drill -- --by-hand`);
      return { session, kills: null };
    }
  }
  const kills = await judge(session, record, lastFlight);
  kills.forEach((kill) => say(`${describeKill(kill)}\n`));
  return { session, kills };
}
