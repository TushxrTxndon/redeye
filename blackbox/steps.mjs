// What the log's order tells about steps. No step or agent is known by name here: crew.mjs may get new ones.

const keyOf = ({ step, next }) => JSON.stringify([step, next]);

/** Steps are called `agent-word`, and a finished step says in `next` which word comes after it. */
const names = (next, step) => typeof next === 'string' && (step === next || step.endsWith(`-${next}`));

function byFlight(events) {
  const flights = Map.groupBy(events.filter(({ flight }) => flight !== undefined), ({ flight }) => flight);
  // A restart stops every flight.
  const restarts = events.filter(({ event }) => event === 'shift-resume');
  return [...flights].map(([flight, own]) => [flight, [...own, ...restarts].toSorted((a, b) => a.line - b.line)]);
}

/** Which step followed which result while nothing interrupted the flight. */
function learnRoutes(flights) {
  const routes = new Map();
  for (const [, events] of flights) {
    let last = null;
    for (const { event, agent, next } of events) {
      if (event === 'step-done') last = { step: agent, next };
      else if (event === 'step-start' && last) {
        const key = keyOf(last);
        routes.set(key, (routes.get(key) ?? new Set()).add(agent));
        last = null;
      } else if (event === 'shift-resume' || event === 'flight-start') last = null;
    }
  }
  return routes;
}

/** Why a finished step starts again: a 'loop' on purpose, a 'repeat' that should not be, or 'unclear'. */
function judgeRepeat(step, { open, last, done, interrupted }, { routes, steps }) {
  // Another step was cut off, and only that one may start again.
  if (open && interrupted) return 'repeat';
  if (names(last.next, step)) return 'loop';
  if (last.step === step) return 'repeat';
  if (!interrupted) return 'loop';
  const known = routes.get(keyOf(last));
  if (known) return known.has(step) ? 'loop' : 'repeat';
  // The flight was on its way to a step that it had not flown yet, so it was not going round.
  const ahead = steps.some((name) => names(last.next, name) && !done.some((entry) => entry.step === name));
  return ahead ? 'repeat' : 'unclear';
}

function walk(flight, events, learned) {
  const found = [];
  // `done` holds the finished steps of the current pass: a loop takes back everything after its first step.
  const state = { done: [], open: null, last: null, interrupted: false };

  function start({ agent: step, at }) {
    const index = state.done.findIndex((entry) => entry.step === step);
    if (state.open !== step && index >= 0) {
      const kind = judgeRepeat(step, state, learned);
      if (kind !== 'loop') found.push({ kind, flight, step, finishedAt: state.done[index].at, startedAt: at });
      state.done.splice(index);
    }
    state.open = step;
    state.interrupted = false;
  }

  for (const event of events) {
    if (event.event === 'step-start') start(event);
    if (event.event === 'step-done') {
      state.last = { step: event.agent, next: event.next };
      state.done.push({ step: event.agent, at: event.at });
      state.open = null;
    }
    // A flight that had to wait is taken up from its checkpoint too.
    if (event.event === 'shift-resume' || event.event === 'flight-start') state.interrupted = true;
  }
  return found;
}

/** Finished steps that started again without a loop, and those where the log cannot tell. */
export function findRepeats(events) {
  const flights = byFlight(events);
  const started = events.filter(({ event }) => event === 'step-start').map(({ agent }) => agent);
  const learned = { routes: learnRoutes(flights), steps: [...new Set(started)] };
  return flights.flatMap(([flight, own]) => walk(flight, own, learned));
}

const GITHUB = Symbol('GitHub');

/** Follows the log and knows what Redeye was doing after each event. */
function createFollower() {
  const open = new Map();
  const waits = new Set();
  const leave = ({ flight }) => {
    open.delete(flight);
    waits.delete(flight);
  };
  const seen = {
    'step-start': ({ flight, agent }) => open.set(flight, agent),
    'step-done': ({ flight }) => open.delete(flight),
    'flight-waits': ({ flight }) => {
      open.delete(flight);
      waits.add(flight);
    },
    'flight-start': leave,
    'flight-failed': leave,
    'flight-done': leave,
    'poll-failed': () => waits.add(GITHUB),
    'flight-booked': () => waits.delete(GITHUB),
    heartbeat: ({ reached }) => reached === true && waits.delete(GITHUB),
    'shift-resume': () => open.clear(),
  };
  return {
    see: (event) => Object.hasOwn(seen, event.event) && seen[event.event](event),
    doing() {
      if (open.size > 0) return { kind: 'steps', step: [...open.values()].at(-1) };
      return { kind: waits.size > 0 ? 'waiting' : 'idle' };
    },
  };
}

/** Milliseconds in steps, waiting, idle and cut off, and for each step. Time that runs backwards counts as none. */
export function spendTime(events) {
  const total = { steps: 0, waiting: 0, idle: 0, cutOff: 0 };
  const perStep = new Map();
  const follower = createFollower();
  for (const [index, event] of events.entries()) {
    follower.see(event);
    const next = events[index + 1];
    if (!next) break;
    const ms = Math.max(0, next.at - event.at);
    const { kind, step } = follower.doing();
    // Nobody wrote down when the process died, so this stretch belongs to nothing else.
    if (next.event === 'shift-resume') total.cutOff += ms;
    else {
      total[kind] += ms;
      if (step) perStep.set(step, (perStep.get(step) ?? 0) + ms);
    }
  }
  return { ...total, perStep: [...perStep].toSorted(([, a], [, b]) => b - a) };
}
