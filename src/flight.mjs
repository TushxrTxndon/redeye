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

const NEW_REPAIR = { refusedBy: null, commit: null, patch: '', gate: null };

/** A flight's file or result in which every shared field has a value, also when an older Redeye saved it. */
export function withDefaults(saved) {
  const repairs = (saved.repairs ?? []).map((repair) => ({ ...NEW_REPAIR, ...repair }));
  return { notes: [], ci: null, stillRed: [], proofs: null, effects: [], ...saved, repairs };
}

export function openFile(flight) {
  return withDefaults({
    flight, next: null, status: null, verdict: null, why: '', failures: [], messages: {}, issues: [], reasons: [], refusedBy: null,
    paths: [], advice: null, base: null, ran: null, head: null, rerun: null, layout: null, repairs: [], fixBranch: null, fix: null, gate: null,
    // Only the Dispatcher reads it, and a file without it was not asked. So it is no shared field, and no result gets it.
    coverageBefore: null,
  });
}

/** The failures that the formatter did not solve. */
export const failuresLeft = ({ failures, layout }) => failures.filter((id) => !layout?.solved.includes(id));

/** The file with more known about its newest repair. */
export const noteRepair = (file, change) => ({ ...file, repairs: file.repairs.with(-1, { ...file.repairs.at(-1), ...change }) });

/** This attempt does not count. The debrief decides whether there is another one. */
export const refuse = (file, refusedBy, reasons) =>
  go(noteRepair(file, { refusedBy, reasons }), 'debrief', { refusedBy, reasons });

/** When the layout alone was refused before it was published, Tirion works from the author's commit, as without a formatter. */
const withoutRefusedLayout = ({ repairs, fix }) => (repairs.at(-1).by === 'formatter' && !fix ? { layout: null } : {});

/** Ends the flight, or sends it round again. */
export function debrief({ maxRepairs }) {
  return (file) => {
    if (file.status) return go(file, 'done');
    if (file.repairs.length < maxRepairs) return go(file, 'brief', withoutRefusedLayout(file));
    // Only a repair that was cut off is refused without a reason.
    const [reason = 'Tirion did not finish it.'] = file.reasons;
    return go(file, 'done', { status: 'diverted', why: `${file.why} No repair was good enough: ${reason}` });
  };
}
