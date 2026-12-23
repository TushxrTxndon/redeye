import { join } from 'node:path';
import { loadConfig } from '../src/config.mjs';
import { readJson } from '../src/files.mjs';
import { readEvents } from '../src/log.mjs';

// Whatever follows a step that was started, whether it succeeded or not.
const AFTER_A_STEP = new Set(['step-done', 'flight-waits', 'flight-failed', 'flight-done']);

// Tirion needs a moment to start before a kill can hit it at work.
const AT_WORK_MS = 5000;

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

/** Whatever comes after its start in the log, Tirion's own end or another event, means that it may not be at work any more. */
const isTirionAtWork = (newest, now) =>
  newest.agent === 'mechanic' && newest.event === 'start' && now - Date.parse(newest.at) >= AT_WORK_MS;

/**
 * The step that runs now as { flight, step }, or null. A step from before `since` was cut off with an earlier process.
 * With `during` it counts only while Tirion is at work on a repair, and the answer says so.
 */
export function runningStep({ runsDir, runId }, { since, now, during = null }) {
  let events;
  try {
    events = readEvents(join(runsDir, `${runId}.jsonl`));
  } catch {
    return null;
  }
  const last = events.findLast(({ event }) => event === 'step-start' || AFTER_A_STEP.has(event));
  if (last?.event !== 'step-start' || Date.parse(last.at) <= since) return null;
  const running = { flight: last.flight, step: last.agent };
  if (!during) return running;
  return isTirionAtWork(events.at(-1), now) ? { ...running, during } : null;
}
