import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { createSqliteSideEffectLedger } from '@future-agi/omega-core';

const AGAIN = ' again ';
const STAGES = ['push', 'draft', 'comment'];

// Omega sorts by name. The clock can give two rows the same time, and then the order of the steps decides.
const byTime = (a, b) =>
  a.at.localeCompare(b.at) || a.attempt - b.attempt || STAGES.indexOf(a.stage) - STAGES.indexOf(b.stage);

function toRow({ workItemId, stage: name, payloadJson, committedAt }) {
  const payload = JSON.parse(payloadJson);
  const [stage, repeat] = name.split(AGAIN);
  const flight = workItemId.slice(0, workItemId.lastIndexOf('-'));
  return { flight, attempt: payload.attempt, stage, payload, at: committedAt, repeated: repeat !== undefined };
}

/**
 * One row for every write to GitHub, in Omega's SQLite ledger. It records what happened and decides nothing: the lookup
 * before each write is what prevents a second one. A ledger that fails costs a row, never a flight.
 */
export function createEffects({ stateDir, runId, log, now = Date.now }) {
  function withLedger(work) {
    const ledger = createSqliteSideEffectLedger({ databasePath: join(stateDir, 'effects.db') });
    try {
      return work(ledger);
    } finally {
      ledger.close();
    }
  }

  /**
   * `payload` has the attempt and what names the result on GitHub, such as the number of the draft, and nothing that
   * differs when a step is only run again. Another result for the same attempt is a write that was repeated.
   */
  function note({ flight, stage, payload }) {
    const resultHash = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
    const row = {
      societyId: runId,
      workItemId: `${flight.id}-${payload.attempt}`,
      leaseId: runId, // Omega wants one, but only one Redeye runs at a time.
      workerPid: process.pid,
      resultHash,
      payload,
      committedAt: new Date(now()).toISOString(),
    };
    try {
      withLedger((ledger) => {
        const { record } = ledger.commitOnce({ ...row, stage });
        if (record.resultHash !== resultHash) ledger.commitOnce({ ...row, stage: `${stage}${AGAIN}${resultHash}` });
      });
    } catch (error) {
      log('dispatcher', 'effect-lost', { flight: flight.id, stage, error });
    }
  }

  /** The rows of this run, oldest first. */
  function list() {
    try {
      return withLedger((ledger) => ledger.list(runId)).map(toRow).sort(byTime);
    } catch (error) {
      log('tower', 'effects-unread', { error });
      return [];
    }
  }

  /** The rows of one flight, as its result keeps them. */
  const rowsOf = ({ id }) => list()
    .filter(({ flight }) => flight === id)
    .map(({ stage, at, repeated }) => ({ stage, at, ...(repeated && { repeated }) }));

  return { note, list, rowsOf };
}

const wrote = ({ effects = [] }, stage) => effects.some((row) => row.stage === stage);

/** Whether a write that the result itself proves has no row. */
function lacksRow(result) {
  if (result.fix && !(wrote(result, 'push') && wrote(result, 'draft'))) return true;
  return result.status === 'landed' && !wrote(result, 'comment');
}

/** What a shift left on GitHub, or null when rows are missing. A later attempt pushes to the same branch, so flights are counted. */
export function countEffects(results) {
  if (results.some(lacksRow)) return null;
  const flightsWith = (stage) => results.filter((result) => wrote(result, stage)).length;
  return {
    branches: flightsWith('push'),
    drafts: flightsWith('draft'),
    comments: flightsWith('comment'),
    repeated: results.flatMap(({ effects = [] }) => effects).filter(({ repeated }) => repeated).length,
  };
}

/** The same in words, to stand after "Written to GitHub:". */
export function describeEffects(results) {
  const counts = countEffects(results);
  if (!counts) return 'not checked, because the record of the writes is incomplete.';
  const { branches, drafts, comments, repeated } = counts;
  const written = [
    `${branches} ${branches === 1 ? 'branch' : 'branches'}`,
    `${drafts} ${drafts === 1 ? 'draft' : 'drafts'}`,
    `${comments} ${comments === 1 ? 'comment' : 'comments'}`,
  ];
  return `${written.join(', ')}. Repeated after a restart: ${repeated}.`;
}
