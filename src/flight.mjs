/** GitHub, SonarQube or the network failed. Not the PR's fault, so Tower tries the step again later. */
export class Unreachable extends Error {
  name = 'Unreachable';
}

export async function remote(what, call) {
  try {
    return await call();
  } catch (error) {
    throw new Unreachable(`${what}: ${error.message}`, { cause: error });
  }
}

// Every step takes the flight's file, a plain JSON object, and returns a new one. `next` picks the edge to follow.
export const go = (file, next, change = {}) => ({ ...file, ...change, next });
export const end = (file, status, why, change = {}) => go(file, 'debrief', { ...change, status, why });

export function openFile(flight) {
  return {
    flight, next: null, status: null, verdict: null, why: '', failures: [], messages: {}, issues: [], reasons: [], refusedBy: null,
    paths: [], advice: null, base: null, ran: null, head: null, rerun: null, repairs: [], fix: null, gate: null,
  };
}

/** This attempt does not count. The debrief decides whether there is another one. */
export function refuse(file, refusedBy, reasons) {
  const repairs = file.repairs.with(-1, { ...file.repairs.at(-1), reasons });
  return go(file, 'debrief', { refusedBy, reasons, repairs });
}

/** Ends the flight, or sends it round again. */
export function debrief({ maxRepairs }) {
  return (file) => {
    if (file.status) return go(file, 'done');
    if (file.repairs.length < maxRepairs) return go(file, 'brief');
    return go(file, 'done', { status: 'diverted', why: `${file.why} No repair was good enough.` });
  };
}
