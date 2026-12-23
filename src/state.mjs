import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { readJson, writeAtomic } from './files.mjs';
import { withDefaults } from './flight.mjs';

const HOUR_MS = 3_600_000;
const BUSY = 5; // SQLITE_BUSY
const PRIMARY_CODE = 0xff; // the bits above it only say which kind of busy, such as SQLITE_BUSY_RECOVERY

// A database nobody refers to is closed by garbage collection, and its lock goes with it.
const held = new Set();

/**
 * Holds the state folder for this process. The operating system drops the lock with the process, however
 * it dies, so there is no leftover to judge by its age or by a pid that another program may have by now.
 */
export function lockState(dir) {
  mkdirSync(dir, { recursive: true });
  const database = new DatabaseSync(join(dir, 'lock.db'));
  try {
    database.exec('BEGIN EXCLUSIVE');
  } catch (error) {
    database.close();
    if ((error.errcode & PRIMARY_CODE) !== BUSY) throw error;
    throw new Error(`another Redeye is using ${dir}: stop it first, or set another stateDir`, { cause: error });
  }
  held.add(database);
  return () => {
    if (held.delete(database)) database.close();
  };
}

// What a shift that an older Redeye saved does not have.
const NEWER_FIELDS = { command: null, baseBranch: null, only: null, imageId: null, budget: null, spend: [] };

function newShift({ config, command, imageId = null, now }) {
  const startedAt = new Date(now).toISOString();
  return {
    runId: `${startedAt.slice(0, 19).replaceAll(/[-:]/g, '').replace('T', '-')}-${randomBytes(2).toString('hex')}`,
    repo: config.target.repo,
    startedAt,
    endsAt: new Date(now + config.hours * HOUR_MS).toISOString(),
    finishedAt: null,
    polls: 0,
    restarts: 0,
    sonarProject: config.sonar.project,
    headline: null,
    command,
    baseBranch: config.target.base,
    only: config.target.only ?? null, // the numbers of the only pull requests it looks at, or null for all
    imageId,
    budget: config.budget,
    spend: [], // what each run of a model used, as src/budget.mjs notes it
  };
}

/** All that two lists of pull requests allow together. Null allows every one. */
const eitherOf = (one, other) => one && other && [...new Set([...one, ...other])];

function readState(file) {
  const state = readJson(file, { shift: null, command: null, flights: [], published: [] });
  if (state.shift) state.shift = { ...structuredClone(NEWER_FIELDS), ...state.shift };
  for (const entry of state.flights) entry.result &&= withDefaults(entry.result);
  return state;
}

/** One file with the shift and its flights. Every change is saved before the next thing happens. */
export function createState(dir) {
  const file = join(dir, 'shift.json');
  const state = readState(file);
  const save = () => writeAtomic(file, `${JSON.stringify(state, null, 2)}\n`);

  return {
    get shift() { return state.shift; },
    get command() { return state.command; },
    get flights() { return state.flights; },
    get published() { return state.published; },

    get isOpen() { return state.shift !== null && state.shift.finishedAt === null; },
    pending: () => state.flights.filter((entry) => !entry.result),
    results: () => state.flights.flatMap((entry) => entry.result ?? []),

    start({ config, command, imageId, now }) {
      Object.assign(state, { shift: newShift({ config, command, imageId, now }), command, flights: [] });
      save();
    },
    resume({ imageId = state.shift.imageId, budget = state.shift.budget, only = state.shift.only } = {}) {
      state.shift.restarts += 1;
      state.shift.budget = budget;
      // The config may have changed meanwhile, and the report speaks of the whole shift.
      state.shift.only = eitherOf(state.shift.only, only);
      // Once the image was replaced, or was not noted at first, no single id is true of the whole shift.
      if (imageId !== state.shift.imageId) state.shift.imageId = null;
      save();
    },
    /** Returns whether the flight is new. A flight that already has a fix PR is never flown again. */
    book(flight) {
      if (state.published.includes(flight.id) || state.flights.some((entry) => entry.flight.id === flight.id)) return false;
      state.flights.push({ flight, startedAt: null, resumes: 0, failures: 0, result: null });
      save();
      return true;
    },
    finish(entry, result) {
      entry.result = result;
      if (result.fix) state.published.push(entry.flight.id);
      save();
    },
    close(now) {
      state.shift.finishedAt = new Date(now).toISOString();
      save();
    },
    save,
  };
}
