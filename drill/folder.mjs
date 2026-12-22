import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { readJson, writeAtomic } from '../src/files.mjs';

const NOTHING_SPECIAL = { hold: null, slow: false };

/** Everything one flight of the drill leaves on disk. The names after `runs` are the drill's own, the ones before are Redeye's. */
export function pathsOf(root) {
  return {
    state: join(root, 'state'),
    work: join(root, 'work'),
    runs: join(root, 'runs'),
    origin: join(root, 'sample', 'app'),
    config: join(root, 'redeye.config.json'),
    github: join(root, 'github.json'),
    plan: join(root, 'plan.json'),
    held: join(root, 'held.json'),
    calls: join(root, 'calls.jsonl'),
    omega: join(root, 'omega'),
    end: (pid) => join(root, `ended-${pid}.json`),
    output: (pid) => join(root, `night-${pid}.txt`),
  };
}

/** The folder of the flight that `folder` is in, known by its plan. */
export function findRoot(folder) {
  if (existsSync(pathsOf(folder).plan)) return folder;
  const parent = dirname(folder);
  if (parent === folder) throw new Error('this folder does not belong to a flight of the drill');
  return findRoot(parent);
}

/** The real path: the temp folder can be a link, or a short name on Windows, and processes are recognised by their folder. */
export const newFolder = (parent = tmpdir()) => realpathSync.native(mkdtempSync(join(parent, 'redeye-drill-')));

export const removeFolder = (root) => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });

/**
 * What the next process has to do besides flying: `hold` names the step to stand still in, so that it can be killed there,
 * and `slow` gives a person time to stop it. The program under test never sees this file, only the stand-ins do.
 */
export const readPlan = (root) => readJson(pathsOf(root).plan, NOTHING_SPECIAL);
export const writePlan = (root, plan = {}) => writeAtomic(pathsOf(root).plan, JSON.stringify({ ...NOTHING_SPECIAL, ...plan }));
