import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createBudget, describeSpend, estimateIn } from '../src/budget.mjs';

function setup(limits, rows = []) {
  const events = [];
  let saves = 0;
  const budget = createBudget({ limits, rows, save: () => { saves += 1; }, log: (...event) => events.push(event) });
  return { budget, rows, events, saves: () => saves };
}

test('the estimate is the total of the session, and null when there is none that can be used', () => {
  const textOf = (usage) => JSON.stringify({ usage });
  assert.equal(estimateIn(textOf({ turn: { estimated_usd_micros: 5 }, session: { estimated_usd_micros: 12 } })), 12);
  assert.equal(estimateIn(textOf({ session: { estimated_usd_micros: 0 } })), 0);
  for (const value of [null, -1, '12', {}]) assert.equal(estimateIn(textOf({ session: { estimated_usd_micros: value } })), null);
  for (const text of [undefined, '', '{"usage":', 'null', '42', '{}', textOf({})]) assert.equal(estimateIn(text), null, text);
});

test('a limit that is reached refuses, and one that is not does not', () => {
  const { budget } = setup({ flightUsd: 5, nightUsd: 8 });
  budget.note({ flight: 'a', usdMicros: 4_999_990 });
  assert.equal(budget.refusal('a'), null);
  budget.note({ flight: 'a', usdMicros: 10 });
  assert.equal(budget.refusal('a'), 'The budget for one pull request is used up: about $5.00 of $5.00, estimated at list prices.');
  assert.equal(budget.refusal('b'), null);
  budget.note({ usdMicros: 3_100_000 });
  assert.equal(budget.refusal('b'), 'The budget for the night is used up: about $8.10 of $8.00, estimated at list prices.');
});

test('without limits nothing is refused', () => {
  for (const limits of [{ flightUsd: null, nightUsd: null }, null]) {
    const { budget } = setup(limits);
    budget.note({ flight: 'a', usdMicros: 1e12 });
    assert.equal(budget.refusal('a'), null);
  }
});

test('a session that was resumed counts once, with its last total, and every other run counts by itself', () => {
  const { budget, rows, saves } = setup({ flightUsd: 5, nightUsd: null });
  budget.note({ flight: 'a', run: '1 s', usdMicros: 2_000_000 });
  budget.note({ flight: 'a', run: '1 s', usdMicros: 3_000_000 });
  budget.note({ flight: 'a', run: '1 s', usdMicros: null });
  budget.note({ flight: 'b', run: '1 s', usdMicros: 1_000_000 });
  budget.note({ flight: 'a', usdMicros: 7 });
  budget.note({ flight: 'a', usdMicros: 7 });
  assert.deepEqual(rows.map(({ usdMicros }) => usdMicros), [3_000_000, 1_000_000, 7, 7]);
  assert.equal(saves(), 6, 'each one is on disk before the next thing happens');
});

test('a run without an estimate counts as 0, is logged once and is told', () => {
  const { budget, rows, events } = setup({ flightUsd: 5, nightUsd: 30 });
  budget.note({ flight: 'a', run: '1 s', usdMicros: null });
  budget.note({ usdMicros: undefined });
  budget.note({ flight: 'a', usdMicros: 3_200_000 });
  assert.equal(budget.refusal('a'), null);
  assert.deepEqual(events, [['tower', 'spend-unknown', { flight: 'a' }], ['tower', 'spend-unknown', {}]]);
  const told = describeSpend({ budget: { flightUsd: 5, nightUsd: 30 }, spend: rows });
  assert.equal(told, 'about $3.20 of $30.00, estimated at list prices, not known for 2 of 3 runs');
});

test('counted notes what each thought used, for its flight', async () => {
  const { budget, rows } = setup(null);
  const thinker = { id: 'tirion', async generate({ messages, onSpend }) { onSpend(9); return messages; } };
  const counted = budget.counted(thinker, 'a');
  assert.equal(counted.id, 'tirion');
  assert.deepEqual(await counted.generate({ messages: ['x'] }), ['x']);
  assert.deepEqual(rows, [{ flight: 'a', run: null, usdMicros: 9 }]);
});
