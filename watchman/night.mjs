import { join } from 'node:path';
import { loadConfig } from '../src/config.mjs';
import { readJson } from '../src/files.mjs';
import { readEvents } from '../src/log.mjs';

// Whatever follows a step that was started, whether it succeeded or not.
const AFTER_A_STEP = new Set(['step-done', 'flight-waits', 'flight-failed', 'flight-done']);

/** The shift on disk and the folder of its log, or null. What is wrong with a config is for Redeye itself to tell. */
export function readShift({ env, file }) {
  try {
    const { stateDir, runsDir } = loadConfig({ env, file });
    const { shift } = readJson(join(stateDir, 'shift.json'), { shift: null });
    return shift && { ...shift, runsDir };
  } catch {
    return null;
  }
}

/** The step that runs now as { flight, step }, or null. A step from before `since` was cut off with an earlier process. */
export function runningStep({ runsDir, runId }, since) {
  let events;
  try {
    events = readEvents(join(runsDir, `${runId}.jsonl`));
  } catch {
    return null;
  }
  const last = events.findLast(({ event }) => event === 'step-start' || AFTER_A_STEP.has(event));
  return last?.event === 'step-start' && Date.parse(last.at) > since ? { flight: last.flight, step: last.agent } : null;
}
