const iso = (ms) => new Date(ms).toISOString();

/**
 * Kills the child `count` times, at moments that are written down first, and each time in another flight.
 * `during` is "repair" when only repairs are to be hit. `random(max)` draws a whole number below `max`.
 */
export function createPlug({ count, during, now, random, note }) {
  const hit = new Set();
  let planned = [];
  let endsAt = 0;

  return {
    /** Draws the moments in what is left of the first third of the night. */
    plan(shift) {
      if (count === 0) return;
      const start = Date.parse(shift.startedAt);
      endsAt = Date.parse(shift.endsAt);
      const from = Math.max(now(), start);
      const room = start + Math.floor((endsAt - start) / 3) - from;
      if (room <= 0) {
        note('skipped', { kills: count, why: 'the first third of the night is over' });
        return;
      }
      planned = Array.from({ length: count }, () => from + random(room)).sort((a, b) => a - b);
      note('planned', { kills: planned.map(iso) });
    },
    /** Returns whether the child was killed. After the hours a kill would cost a flight its end, so there is none. */
    pull(child, stepNow) {
      if (planned.length === 0 || now() < planned[0] || now() >= endsAt) return false;
      const running = stepNow();
      if (!running || hit.has(running.flight) || !child.kill('SIGKILL')) return false;
      hit.add(running.flight);
      note('killed', { pid: child.pid, ...running, plannedAt: iso(planned.shift()) });
      return true;
    },
    skipRest(why = `no ${during ?? 'step'} was running any more in a flight that was not killed yet`) {
      for (const at of planned.splice(0)) note('skipped', { plannedAt: iso(at), why });
    },
  };
}
