import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { describeEffects } from '../src/effects.mjs';
import { readEvents } from '../src/log.mjs';
import { lockState } from '../src/state.mjs';
import { BASE, createWorld, HEAD, NEWS } from './fixtures/fake-world.mjs';

const NIGHT = fileURLToPath(new URL('fixtures/fake-world.mjs', import.meta.url));
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

const startNight = (root, command, stopAt = '') =>
  spawn(process.execPath, [NIGHT, root, command, stopAt], { stdio: ['ignore', 'ignore', 'inherit'] });

/** Starts the shift, waits until it is in the middle of `stopAt`, and kills it there. */
async function killAt(root, command, stopAt) {
  const marker = join(root, 'stopped');
  rmSync(marker, { force: true });
  const night = startNight(root, command, stopAt);
  while (!existsSync(marker)) {
    assert.equal(night.exitCode, null, `the night ended before ${stopAt}`);
    await sleep(25);
  }
  assert.throws(() => lockState(join(root, 'state')), /another Redeye/);
  night.kill('SIGKILL');
  await once(night, 'exit');
  return readJson(join(root, 'state', 'shift.json')).shift;
}

for (const [command, stops, repeated] of [
  // What was cut off after its effect is asked for again, and finds its own result.
  [
    'once',
    ['before:navigate', 'before:repair', 'after:commit', 'before:review', 'after:push', 'after:open', 'after:comment', 'after:announce'],
    ['commit', 'push', 'open', 'comment', 'announce'],
  ],
  [
    'watch',
    ['before:test', 'after:navigate', 'before:commit', 'after:review', 'before:push', 'after:checks', 'before:announce'],
    ['navigate', 'review', 'checks'],
  ],
]) {
  test(`${command}, killed ${stops.length} times in one flight, finishes it once`, async (t) => {
    const root = mkdtempSync(join(tmpdir(), 'redeye night '));
    t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
    const shifts = [];
    for (const stopAt of stops) shifts.push(await killAt(root, command, stopAt));
    const [exitCode] = await once(startNight(root, command), 'exit');
    assert.equal(exitCode, 0);

    const { shift, flights } = readJson(join(root, 'state', 'shift.json'));
    for (const earlier of shifts) assert.deepEqual([earlier.runId, earlier.endsAt], [shift.runId, shift.endsAt]);
    assert.deepEqual([shift.restarts, shift.finishedAt !== null], [stops.length, true]);
    const [{ result }] = flights;
    // By the time of the announcement the flight is over.
    const resumes = stops.filter((stop) => !stop.endsWith('announce')).length;
    assert.deepEqual([flights.length, result.status, result.repairs.length, result.resumes], [1, 'landed', 1, resumes]);

    const world = createWorld(root);
    for (const name of ['navigate', 'repair', 'commit', 'review', 'push', 'open', 'gate', 'checks', 'comment', 'announce']) {
      assert.equal(world.named(name).length, repeated.includes(name) ? 2 : 1, name);
    }
    assert.deepEqual(world.named('test').map(({ detail }) => detail), [HEAD, HEAD, BASE, '1'.repeat(40), '1'.repeat(40)]);
    assert.equal(new Set(world.named('push').map(({ detail }) => detail.sha)).size, 1);
    assert.equal(Object.keys(readJson(join(root, 'fix-prs.json'))).length, 1);
    assert.equal(Object.keys(readJson(join(root, 'comments.json'))).length, 1);
    assert.deepEqual(result.effects.map(({ stage }) => stage), ['push', 'draft', 'comment']);
    assert.equal(describeEffects([result]), '1 branch, 1 draft, 1 comment. Repeated after a restart: 0.');

    const logs = readdirSync(join(root, 'runs')).filter((name) => name.endsWith('.jsonl') && !name.endsWith('-trace.jsonl'));
    assert.deepEqual(logs, [`${shift.runId}.jsonl`]);
    const { headline, handover } = JSON.parse(NEWS);
    assert.equal(shift.headline, headline);
    assert.equal(readFileSync(join(root, 'runs', `${shift.runId}-handover.txt`), 'utf8'), `${handover}\n`);

    const entries = readEvents(join(root, 'runs', logs[0]));
    assert.deepEqual(entries.filter(({ event }) => event === 'handoff').map(({ from, to }) => `${from} > ${to}`), [
      'Inspector > Navigator', 'Navigator > Mechanic', 'Mechanic > Inspector', 'Inspector > Reviewer', 'Reviewer > Dispatcher',
    ]);
    const events = entries.map(({ event }) => event);
    assert.equal(events.filter((event) => event === 'shift-start').length, 1);
    assert.equal(events.filter((event) => event === 'shift-resume').length, stops.length);
    assert.equal(events.filter((event) => event === 'flight-done').length, 1);
  });
}
