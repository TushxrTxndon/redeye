import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHandoffLog, handoffAfter } from '../src/handoffs.mjs';

const file = (change) => ({
  flight: { id: 'pr7-a' }, next: 'brief', failures: [], issues: ['x'], advice: null, reasons: [], refusedBy: null, repairs: [], ran: 1, ...change,
});

test('each hand-over is told in one short sentence', () => {
  const what = (step, change) => handoffAfter(step, file(change)).what;
  assert.equal(what('inspector-layout', { failures: ['a', 'b'] }), '2 failing tests to explain.');
  assert.equal(what('inspector-layout', { failures: ['a', 'b'], layout: { solved: ['a'] } }), '1 failing test to explain.');
  assert.equal(what('inspector-checks'), '1 SonarQube finding to explain.');
  assert.equal(what('navigator-plan', { next: 'order' }), 'The failure as it is, without advice.');
  assert.equal(what('mechanic-guard', { next: 'proof', repairs: [{ files: 1, lines: 2 }] }), 'A repair of 2 lines in 1 file to prove.');
  assert.equal(what('tower-debrief', { refusedBy: 'Mechanic' }), 'Refused: the repair was not finished.');
  assert.equal(what('navigator-plan', { next: 'order', advice: { cause: 'x\n'.repeat(500) } }).length, 200);
});

test('work that stays with a role, or ends, is no hand-over', () => {
  assert.equal(handoffAfter('mechanic-order', file({ next: 'repair' })), null);
  assert.equal(handoffAfter('inspector-base', file({ next: 'layout' })), null);
  assert.equal(handoffAfter('inspector-layout', file({ next: 'proof' })), null);
  assert.equal(handoffAfter('navigator', undefined), null);
});

test('a log that cannot be read does not stop the flight', () => {
  const events = [];
  const logHandoff = createHandoffLog({ log: (...event) => events.push(event), readLog: () => { throw new Error('corrupt line'); } });
  logHandoff('inspector-layout', file());
  logHandoff('inspector-layout', file());
  assert.deepEqual(events.map(([agent, event]) => [agent, event]), [['inspector', 'handoff']]);
});
