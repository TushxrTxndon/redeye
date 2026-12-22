import { judgeKill, progressOf, repetitions } from './checks.mjs';
import { fly, killAt } from './flight.mjs';
import { describeKill } from './print.mjs';
import { sweep } from './processes.mjs';
import { learnSteps, readCalls, readRecord } from './record.mjs';
import { prepare } from './sample.mjs';

const AT_ONCE = 4;
const MINUTES = 5;
// The installed Tirion thinks for minutes, and a refused repair is tried again.
const MINUTES_WITH_TIRION = 45;

export const limits = (realTirion) => ({ realTirion, minutes: realTirion ? MINUTES_WITH_TIRION : MINUTES });

/** A flight nobody stops. It shows which steps there are and how the others have to end. */
export async function flyClean(folder, { realTirion = false, onLine } = {}) {
  const root = await prepare(folder, 'clean', { realTirion });
  const { pid, startedAt, endedAt, lastWords } = await fly(root, { ...limits(realTirion), onLine });
  const { status, runId, events } = await readRecord(root);
  if (status !== 'landed') {
    throw new Error(`the clean flight ended as ${status ?? 'unfinished'}, not landed, so there is nothing to compare a killed one with. ${lastWords}`);
  }
  return { status, runId, pid, startedAt, endedAt, steps: learnSteps(events, readCalls(root)) };
}

/** The processes of the drill that had to be ended, or null when this computer does not show its processes. */
export const findLeftovers = (root, known) => sweep(root, known).catch(() => null);

/** Puts the evidence about one kill into the form that is printed and written to the receipt. */
export function report({ kill, restart, before, next, final, clean, leftovers }) {
  const { kept, cut } = progressOf(before);
  const { resumed, again } = repetitions(before, next);
  return {
    step: kill.step, pid: kill.pid, startedAt: kill.startedAt, killedAt: kill.killedAt, code: kill.code, signal: kill.signal,
    restartPid: restart.pid, restartedAt: restart.startedAt, endedAt: restart.endedAt, runId: before.runId,
    kept, cut, repeated: [...new Set([...resumed, ...again])], status: final.status,
    checks: judgeKill({ kill, before, next, final, clean, leftovers, lastWords: restart.lastWords }),
  };
}

/** One flight, in the folder `name` of the drill, that is killed in the middle of `target` and started again. */
export async function testKill(folder, name, target, { clean, realTirion = false, onLine, say = () => {} }) {
  const root = await prepare(folder, name, { realTirion });
  const kill = await killAt(root, target, { ...limits(realTirion), onLine });
  const before = await readRecord(root);
  say(`Killed process ${kill.pid} with SIGKILL in ${target.step}. Starting Redeye again.`);
  const restart = await fly(root, { ...limits(realTirion), onLine });
  const final = await readRecord(root);
  const leftovers = await findLeftovers(root, kill.family);
  const result = report({ kill, restart, before, next: final, final, clean, leftovers });
  say(`${describeKill(result)}\n`);
  return result;
}

export async function inParallel(items, work, atOnce = AT_ONCE) {
  const results = [];
  const queue = items.entries();
  const worker = async () => {
    for (const [index, item] of queue) results[index] = await work(item, index);
  };
  await Promise.all(Array.from({ length: Math.min(atOnce, items.length) }, worker));
  return results;
}

/** The steps to kill at: every one, the one that was named, or by default the first that has Tirion working. */
export function chooseTargets(steps, { everyStep, at }) {
  if (everyStep) return steps;
  const found = steps.find(({ step, tirion }) => (at ? step === at : tirion));
  if (found) return [found];
  const wanted = at ? `no step called "${at}"` : 'no step in which Tirion worked';
  throw new Error(`the clean flight had ${wanted}. Its steps: ${steps.map(({ step }) => step).join(', ')}`);
}
