import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { countEffects, createEffects, describeEffects } from '../src/effects.mjs';

const FLIGHT = { id: 'pr7-aaaaaaaa', number: 7 };
const PUSH = { attempt: 1, branch: 'redeye/pr7-aaaaaaaa', sha: '1'.repeat(40) };
const START = Date.parse('2026-12-21T16:30:00Z');
const at = (minute) => new Date(START + minute * 60_000).toISOString();

function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'redeye effects '));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const events = [];
  const stateDir = join(root, 'state');
  let minute = 0;
  // A ledger of its own each time, as after a restart. Every row is a minute later than the one before.
  const open = (runId = 'run-1') =>
    createEffects({ stateDir, runId, log: (...event) => events.push(event), now: () => START + minute++ * 60_000 });
  return { events, open, stateDir };
}

/** The comment step: it looks first, then writes, then notes. `kill` strikes between the write and its row. */
function commentStep(comments, effects, kill = () => {}) {
  let url = comments.get(FLIGHT.id);
  if (!url) {
    url = `https://github.com/acme/app/pull/7#issuecomment-${comments.size + 1}`;
    comments.set(FLIGHT.id, url);
  }
  kill();
  effects.note({ flight: FLIGHT, stage: 'comment', payload: { attempt: 1, url } });
}

test('a kill after the comment and before its row leaves one comment and one row', (t) => {
  const { events, open } = setup(t);
  const comments = new Map();
  assert.throws(() => commentStep(comments, open(), () => { throw new Error('killed'); }), /killed/);
  assert.deepEqual([comments.size, open().list()], [1, []]);

  commentStep(comments, open());
  // Killed once more, now after the row and before the checkpoint.
  commentStep(comments, open());
  assert.equal(comments.size, 1);
  assert.deepEqual(open().list(), [{
    flight: FLIGHT.id, attempt: 1, stage: 'comment', payload: { attempt: 1, url: comments.get(FLIGHT.id) }, at: at(0), repeated: false,
  }]);
  assert.deepEqual(open().rowsOf(FLIGHT), [{ stage: 'comment', at: at(0) }]);
  assert.deepEqual(events, []);
});

test('rows come in the order of the writes, each under its flight, attempt and run', (t) => {
  const { open } = setup(t);
  const effects = open();
  effects.note({ flight: FLIGHT, stage: 'push', payload: PUSH });
  effects.note({ flight: FLIGHT, stage: 'draft', payload: { attempt: 1, number: 100 } });
  effects.note({ flight: { id: 'pr8-bbbbbbbb' }, stage: 'push', payload: PUSH });
  effects.note({ flight: FLIGHT, stage: 'push', payload: { ...PUSH, attempt: 2, sha: '2'.repeat(40) } });
  open('run-2').note({ flight: FLIGHT, stage: 'comment', payload: { attempt: 1 } });

  assert.deepEqual(effects.list().map(({ flight, attempt, stage }) => [flight, attempt, stage]), [
    [FLIGHT.id, 1, 'push'], [FLIGHT.id, 1, 'draft'], ['pr8-bbbbbbbb', 1, 'push'], [FLIGHT.id, 2, 'push'],
  ]);
  assert.deepEqual(effects.rowsOf(FLIGHT), [{ stage: 'push', at: at(0) }, { stage: 'draft', at: at(1) }, { stage: 'push', at: at(3) }]);
});

test('writes of the same moment stay in the order of the steps', (t) => {
  const { stateDir } = setup(t);
  const effects = createEffects({ stateDir, runId: 'run-1', log: assert.fail, now: () => START });
  for (const attempt of [1, 2]) {
    for (const stage of ['push', 'draft', 'comment']) effects.note({ flight: FLIGHT, stage, payload: { attempt } });
  }
  assert.deepEqual(effects.rowsOf(FLIGHT).map(({ stage }) => stage), ['push', 'draft', 'comment', 'push', 'draft', 'comment']);
});

test('a second draft for the same attempt is a repeat, however often it is noted', (t) => {
  const { open } = setup(t);
  open().note({ flight: FLIGHT, stage: 'push', payload: PUSH });
  for (const number of [100, 101, 101]) open().note({ flight: FLIGHT, stage: 'draft', payload: { attempt: 1, number } });
  const effects = open().rowsOf(FLIGHT);
  assert.deepEqual(effects, [{ stage: 'push', at: at(0) }, { stage: 'draft', at: at(1) }, { stage: 'draft', at: at(2), repeated: true }]);
  assert.deepEqual(countEffects([{ status: 'diverted', fix: { number: 101 }, effects }]), { branches: 1, drafts: 1, comments: 0, repeated: 1 });
});

test('a ledger that fails is logged and stops nothing', (t) => {
  const { events, open, stateDir } = setup(t);
  mkdirSync(join(stateDir, 'effects.db'), { recursive: true });
  open().note({ flight: FLIGHT, stage: 'push', payload: PUSH });
  assert.deepEqual(open().rowsOf(FLIGHT), []);
  assert.deepEqual(events.map(([agent, event, { flight, stage, error }]) => [agent, event, flight, stage, error instanceof Error]), [
    ['dispatcher', 'effect-lost', FLIGHT.id, 'push', true],
    ['tower', 'effects-unread', undefined, undefined, true],
  ]);
});

const rows = (...stages) => stages.map((stage, minute) => ({ stage, at: at(minute) }));
const LANDED = { status: 'landed', fix: { number: 100 }, effects: rows('push', 'draft', 'comment') };

test('the report counts branches, drafts and comments, not pushes', () => {
  assert.equal(describeEffects([LANDED]), '1 branch, 1 draft, 1 comment. Repeated after a restart: 0.');
  const twice = { status: 'landed', fix: { number: 101 }, effects: rows('push', 'draft', 'push', 'comment') };
  const pushed = { status: 'diverted', fix: null, effects: rows('push') };
  assert.equal(describeEffects([LANDED, twice, pushed]), '3 branches, 2 drafts, 2 comments. Repeated after a restart: 0.');
  assert.equal(describeEffects([]), '0 branches, 0 drafts, 0 comments. Repeated after a restart: 0.');
});

test('a write without its row reads "not checked"', () => {
  for (const lost of [
    { ...LANDED, effects: rows('push', 'draft') },
    { ...LANDED, status: 'diverted', effects: rows('push') },
    { ...LANDED, status: 'diverted', effects: rows('draft') },
    { ...LANDED, effects: undefined },
  ]) {
    assert.equal(countEffects([LANDED, lost]), null);
    assert.equal(describeEffects([LANDED, lost]), 'not checked, because the record of the writes is incomplete.');
  }
});
