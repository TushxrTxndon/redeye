import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { appendLine } from '../src/files.mjs';
import { readShift, runningStep } from './night.mjs';
import { createPlug } from './plug.mjs';

const REDEYE = fileURLToPath(new URL('../src/index.mjs', import.meta.url));
const SECOND_MS = 1000;
const PAUSES_MS = [10, 30, 60, 120, 300, 600].map((seconds) => seconds * SECOND_MS);
const LONG_RUN_MS = 30 * 60 * SECOND_MS;
const GRACE_MS = 5 * SECOND_MS;
const MAX_UNOPENED = 3;
const INTERRUPTED = 130;
const SIGNALS = ['SIGINT', 'SIGTERM'];

/** What the watchman did, one JSON line each. Lines from before the shift is open wait for its name. */
function createDiary({ now, print }) {
  const waiting = [];
  let night = null;

  function write({ at, ...entry }) {
    const { runsDir, runId } = night;
    try {
      appendLine(join(runsDir, `${runId}-watchman.jsonl`), JSON.stringify({ at, runId, agent: 'watchman', ...entry }));
    } catch (error) {
      // A full disk is no reason to leave the night alone.
      print(`watchman: ${error.message}`);
    }
  }

  return {
    note(event, data) {
      const at = new Date(now()).toISOString();
      print(`[${at}] watchman ${event} ${JSON.stringify(data)}`);
      if (night) write({ at, event, ...data });
      else waiting.push({ at, event, ...data });
    },
    open(shift) {
      night = shift;
      waiting.splice(0).forEach(write);
    },
  };
}

/** Starts Redeye. `gone` is aborted once it has ended, and `ended` resolves to how. */
function launch({ spawn, env, args }) {
  const child = spawn(process.execPath, [REDEYE, ...args], { env, stdio: ['ignore', 'inherit', 'inherit'] });
  const gone = new AbortController();
  const ended = new Promise((resolve) => {
    const end = (code, signal) => {
      gone.abort();
      resolve({ code, signal });
    };
    child.on('exit', end);
    // A refused kill is reported here too, and then the child still runs.
    child.on('error', () => { if (child.pid === undefined) end(1, null); });
  });
  return { child, gone: gone.signal, ended };
}

/** A shift is opened when it is started and each time it is gone on with. */
const openingOf = (shift) => shift && `${shift.runId} ${shift.restarts}`;

/** Keeps one night running until it is over. Resolves to the exit code. */
export async function keepWatch({ plug: count, during, env, file, print, spawn, sleep, now, random, signals }) {
  const diary = createDiary({ now, print });
  const plug = createPlug({ count, during, now, random, note: diary.note });
  const stop = new AbortController();
  const onSignal = (signal) => stop.abort(signal);
  let night = null;

  /** Sleeps, but not longer than until `signal`. */
  async function nap(ms, signal) {
    try {
      await sleep(ms, undefined, { signal });
    } catch (error) {
      if (!signal.aborted) throw error;
    }
  }

  /** Ctrl+C reaches the child as well, which then ends by itself. SIGTERM reaches only us. */
  async function endChild(child, gone) {
    if (stop.signal.reason === 'SIGTERM') child.kill('SIGTERM');
    await nap(GRACE_MS, gone);
    if (!gone.aborted) child.kill('SIGKILL');
  }

  /** One child from its start to its end. */
  async function watchChild(event) {
    const before = openingOf(readShift({ env, file }));
    const startedAt = now();
    // Once the night has begun, no child may begin another one.
    const { child, gone, ended } = launch({ spawn, env, args: night ? ['watch', '--go-on'] : ['watch'] });
    diary.note(event, { pid: child.pid ?? null });
    let opened = false;
    let planned = false;

    function look() {
      const shift = opened ? null : readShift({ env, file });
      if (!shift || openingOf(shift) === before) return;
      opened = true;
      if (night) return;
      night = shift;
      diary.open(shift);
      plug.plan(shift);
    }

    try {
      const wake = AbortSignal.any([gone, stop.signal]);
      while (!planned && !wake.aborted) {
        await nap(SECOND_MS, wake);
        look();
        planned = opened && !wake.aborted && plug.pull(child, () => runningStep(night, { since: startedAt, now: now(), during }));
      }
      if (!planned && !gone.aborted) await endChild(child, gone);
    } catch (error) {
      // Nobody would watch it any more.
      child.kill('SIGKILL');
      throw error;
    }
    const { code, signal } = await ended;
    diary.note('ended', { pid: child.pid ?? null, code, signal, planned: planned || stop.signal.aborted });
    return { code, planned, opened, ranMs: now() - startedAt };
  }

  function finish(code, why) {
    plug.skipRest(code === 0 ? undefined : why);
    diary.note('done', { code, why });
    return code;
  }

  async function watchNight() {
    let unopened = 0;
    let crashes = 0;
    let event = 'started';
    while (!stop.signal.aborted) {
      const { code, planned, opened, ranMs } = await watchChild(event);
      event = 'restarted';
      if (stop.signal.aborted) break;
      if (code === 0) return finish(0, 'the night is over');
      unopened = opened ? 0 : unopened + 1;
      // An outage must not cost a night that has begun, so that one is given up only after its hours.
      const isNight = night && now() < Date.parse(night.endsAt);
      if (unopened >= MAX_UNOPENED && !isNight) return finish(code ?? 1, `Redeye did not open a shift, ${unopened} times in a row`);
      if (ranMs >= LONG_RUN_MS) crashes = 0;
      if (planned) continue;
      const pause = PAUSES_MS[Math.min(crashes, PAUSES_MS.length - 1)];
      crashes += 1;
      print(`watchman: Redeye ended before the night did. It is started again in ${pause / SECOND_MS} seconds.`);
      await nap(pause, stop.signal);
    }
    return finish(INTERRUPTED, 'stopped by hand');
  }

  SIGNALS.forEach((signal) => signals.on(signal, onSignal));
  try {
    return await watchNight();
  } finally {
    SIGNALS.forEach((signal) => signals.removeListener(signal, onSignal));
  }
}
