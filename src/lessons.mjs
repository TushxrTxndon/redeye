import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { SqliteVectorMemoryStore } from '@future-agi/omega-memory/backends';
import { createMemoryRecord } from '@future-agi/omega-memory/stores';
import { oneLine } from './orders.mjs';

const MAX_RECALLED = 3;
const MAX_QUERY = 2000;
const MAX_PART = 300;
const MAX_TAGS = 20;
const WORKED = new Set(['landed', 'cleared']);

function describeLesson(repo, { paths, failures, advice, repairs }, { status, why }) {
  const refused = repairs.flatMap(({ reasons }) => reasons);
  const parts = [
    ['Repository', repo],
    ['Changed paths', paths.join(', ')],
    ['Broken tests', failures.join(', ')],
    ['Cause', advice?.cause ?? why],
    WORKED.has(status) ? ['What worked', advice?.plan || 'a repair made without a plan'] : ['What stopped it', why],
    ['Refused on the way', refused.join(' ')],
    ['Status', status],
  ];
  return parts.filter(([, text]) => text).map(([name, text]) => `${name}: ${oneLine(text, MAX_PART)}`).join('\n');
}

/**
 * What earlier flights taught, kept across shifts in Omega's SQLite memory store. Omega's file store would need the
 * right to make symbolic links, which Windows gives to few accounts. A store that fails costs a lesson, never a flight.
 */
export function createLessons({ stateDir, repo, scrub, log }) {
  async function withStore(work) {
    mkdirSync(stateDir, { recursive: true });
    // Opened here, because Omega leaves its own handle open when the file turns out to be broken.
    const path = join(stateDir, 'lessons.db');
    const database = new DatabaseSync(path);
    try {
      return await work(await SqliteVectorMemoryStore.open(path, { database }));
    } finally {
      database.close();
    }
  }

  /** The few lessons of this repository that share the most words with `clues`. */
  async function recall(clues) {
    const query = {
      text: oneLine(clues.join(' '), MAX_QUERY),
      // Omega shows a workspace's records only to a query that names it, so repositories never mix.
      scopes: ['workspace'],
      workspaceId: repo,
      limit: MAX_RECALLED,
      retrieval: { mode: 'hybrid', strategy: 'off' },
    };
    try {
      const found = await withStore((store) => store.search(query));
      return found.map(({ record }) => scrub(record.content));
    } catch (error) {
      log('navigator', 'recall-failed', { error });
      return [];
    }
  }

  /** One record per flight: saving it again replaces it. */
  async function remember(flight, file, outcome) {
    // Scrubbed before anything is cut short, or half a secret could slip through.
    const known = scrub({ file, outcome });
    const record = createMemoryRecord({
      scope: 'workspace',
      workspaceId: repo,
      kind: 'episodic',
      importance: 0.5,
      tags: known.file.paths.slice(0, MAX_TAGS),
      content: describeLesson(repo, known.file, known.outcome),
    });
    try {
      await withStore((store) => store.putExact({ ...record, id: `${repo}/${flight.id}` }));
    } catch (error) {
      log('tower', 'lesson-lost', { flight: flight.id, error });
    }
  }

  return { recall, remember };
}
