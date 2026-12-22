// Pulls the plug on a night with the real Mechanic. This file is also the night and the Tirion that it starts.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { appendFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { createMechanic } from '../src/mechanic.mjs';

// Taken away before the import: the fake world starts a shift of its own in a process that has arguments.
const [role, ...rest] = process.argv.splice(2);
const { configOf, createWorld, shift } = await import('./fixtures/fake-world.mjs');

const SELF = fileURLToPath(import.meta.url);
const FAKE = fileURLToPath(new URL('fixtures/fake-tirion.mjs', import.meta.url));
const HOUR = 3_600_000;

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const linesOf = (path) => (existsSync(path) ? readFileSync(path, 'utf8').split('\n').slice(0, -1).map((line) => JSON.parse(line)) : []);

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** One shift in a process of its own, `hoursLater` than now. Only the Mechanic is real. */
async function night([root, command, mode, hoursLater]) {
  const world = createWorld(root);
  const { git } = world.parts;
  // The fake git looks for its own Mechanic's edit.
  const diff = async (dir) => {
    if (existsSync(join(dir, 'fixed.txt'))) writeFileSync(join(dir, 'edited'), '');
    return git.diff(dir);
  };
  const tirion = { ...configOf(root).tirion, command: [process.execPath, SELF, 'tirion', mode, join(root, 'tirions.jsonl')] };
  const config = { tirion };
  const connect = ({ shiftDir, log }) => ({
    ...world.parts,
    git: { ...git, diff },
    mechanic: createMechanic({ config: configOf(root, config), stateDir: shiftDir, log, env: process.env }),
  });
  let skipped = Number(hoursLater) * HOUR;
  const now = () => Date.now() + skipped;
  const pr = command.startsWith('once --pr') ? 7 : null;
  await shift(root, world, { config, run: { command, pr, connect, now, sleep: async (ms) => { skipped += ms; } } });
}

/**
 * A launcher. The fake Tirion behind it is in no job and no process group of ours, so it outlives a killed night on
 * every system. Notes which earlier ones are still at work when it starts.
 */
async function tirion([mode, record, ...args]) {
  const running = linesOf(record).map(({ pid }) => pid).filter(isAlive);
  appendFileSync(`${record}.overlaps`, `${JSON.stringify(running)}\n`);
  const child = spawn(process.execPath, [FAKE, mode, record, ...args], { detached: true, stdio: 'inherit', windowsHide: true });
  [process.exitCode] = await once(child, 'exit');
}

function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'redeye resume '));
  const tirions = () => linesOf(join(root, 'tirions.jsonl'));
  // Omega encrypts its session store. With a key of their own the tests leave the home folder alone.
  const env = { ...process.env, OMEGA_STORE_KEY: randomBytes(32).toString('base64') };
  t.after(() => {
    tirions().map(({ pid }) => pid).filter(isAlive).forEach((pid) => process.kill(pid, 'SIGKILL'));
    rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  });
  const start = (command, mode, hoursLater = 0) =>
    spawn(process.execPath, [SELF, 'night', root, command, mode, String(hoursLater)], { env, stdio: ['ignore', 'ignore', 'inherit'] });
  const state = () => readJson(join(root, 'state', 'shift.json'));

  /** Kills the night while Tirion repairs, and resolves to the shift it leaves behind. */
  async function killWhileRepairing(command) {
    const earlier = tirions().length;
    const plug = start(command, 'hang');
    while (tirions().length === earlier) {
      assert.equal(plug.exitCode, null, 'the night ended before it called Tirion');
      await sleep(25);
    }
    plug.kill('SIGKILL');
    await once(plug, 'exit');
    assert.ok(isAlive(tirions().at(-1).pid), 'Tirion outlives the night');
    return state().shift;
  }
  async function finish(command, hoursLater) {
    const [exitCode] = await once(start(command, 'work', hoursLater), 'exit');
    assert.equal(exitCode, 0);
  }

  /** One landed flight with one repair and one fix PR, and never two Tirions at a time. */
  function assertLanded(runs) {
    const { shift: done, flights } = state();
    assert.notEqual(done.finishedAt, null);
    assert.deepEqual(flights.map(({ result }) => [result.status, result.repairs.length]), [['landed', 1]]);
    assert.equal(Object.keys(readJson(join(root, 'fix-prs.json'))).length, 1);
    assert.equal(createWorld(root).named('push').length, 1);
    assert.deepEqual(linesOf(join(root, 'tirions.jsonl.overlaps')), Array.from({ length: runs }, () => []));
    assert.deepEqual(tirions().map(({ pid }) => pid).filter(isAlive), []);
  }
  return { root, tirions, state, killWhileRepairing, finish, assertLanded };
}

function defineTests() {
  for (const command of ['once --pr 7', 'watch']) {
    test(`${command}, killed twice while Tirion repairs, goes on and lands`, async (t) => {
      const { tirions, state, killWhileRepairing, finish, assertLanded } = setup(t);
      const { runId } = await killWhileRepairing(command);
      await killWhileRepairing(command);
      await finish(command);
      assertLanded(3);
      const { shift: done, flights: [{ result }] } = state();
      assert.deepEqual([done.runId, done.restarts, result.resumes], [runId, 2, 2]);
      assert.match(tirions()[2].order, /^The previous run was interrupted\./);
    });
  }

  for (const [first, next, hoursLater] of [['watch', 'watch', 9], ['once --pr 7', 'watch', 0]]) {
    test(`${first}, killed and followed by ${next} ${hoursLater} hours later, is closed before a new shift lands`, async (t) => {
      const { root, tirions, state, killWhileRepairing, finish, assertLanded } = setup(t);
      const { runId } = await killWhileRepairing(first);
      await finish(next, hoursLater);
      assertLanded(2);
      assert.notEqual(state().shift.runId, runId);
      assert.equal(readdirSync(join(root, 'state', 'shifts')).length, 2);
      const old = readJson(join(root, 'runs', `${runId}-summary.json`));
      assert.notEqual(old.shift.finishedAt, null);
      assert.deepEqual(old.results.map(({ status }) => status), ['diverted']);
      assert.doesNotMatch(tirions()[1].order, /interrupted/);
    });
  }
}

if (role === 'night') await night(rest);
else if (role === 'tirion') await tirion(rest);
else defineTests();
