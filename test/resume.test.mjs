// Pulls the plug on a night with the real Mechanic and thinker. This file is also the night and the Tirion that it starts.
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
import { run } from '../src/exec.mjs';
import { readEvents } from '../src/log.mjs';
import { createMechanic } from '../src/mechanic.mjs';
import { createThinker } from '../src/thinker.mjs';

// Taken away before the import: the fake world starts a shift of its own in a process that has arguments.
const [role, ...rest] = process.argv.splice(2);
const { configOf, createWorld, NEWS, shift } = await import('./fixtures/fake-world.mjs');

const SELF = fileURLToPath(import.meta.url);
const FAKE = fileURLToPath(new URL('fixtures/fake-tirion.mjs', import.meta.url));
const HOUR = 3_600_000;
const TIMEOUT_MS = 180_000;
// Tirion's own modes. The Navigator is the first one that thinks.
const THINKS = 'ask';
const REPAIRS = 'build';

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const linesOf = (path) => (existsSync(path) ? readFileSync(path, 'utf8').split('\n').slice(0, -1).map((line) => JSON.parse(line)) : []);
const addLine = (path, value) => appendFileSync(path, `${JSON.stringify(value)}\n`);
const modeOf = (args) => args[args.indexOf('--mode') + 1];

/** Returns whether there is such a process. Signal 0 only asks. */
function signal(pid, name) {
  try {
    return process.kill(pid, name);
  } catch {
    return false;
  }
}

/** The Tirions that are still at work. One that is known to have ended is left out, as its pid may be another program's. */
function atWork(record) {
  const ended = new Set(linesOf(`${record}.ended`));
  return linesOf(`${record}.started`).filter(({ pid }) => !ended.has(pid) && signal(pid, 0));
}
const editorsIn = (record) => atWork(record).filter(({ mode }) => mode === REPAIRS).map(({ pid }) => pid);

/** One shift in a process of its own, `hoursLater` than now, in which every Tirion in the mode `hangs` never ends. */
async function night([root, command, hangs, hoursLater]) {
  const world = createWorld(root);
  const { git, thinker } = world.parts;
  const { env } = process;
  const tirion = { ...configOf(root).tirion, command: [process.execPath, SELF, 'tirion', hangs, join(root, 'tirions.jsonl')] };
  const config = configOf(root, { tirion });
  // The fake git looks for its own Mechanic's edit.
  const diff = async (dir) => {
    if (existsSync(join(dir, 'fixed.txt'))) writeFileSync(join(dir, 'edited'), '');
    return git.diff(dir);
  };
  // A Tirion runs for every thought, but the words come from the fake world.
  const { generate: think } = createThinker({ config, run, dir: join(config.workDir, 'thinker'), env });
  const generate = async (request) => {
    await think(request);
    return thinker.generate(request);
  };
  const connect = ({ shiftDir, log }) => ({
    ...world.parts,
    git: { ...git, diff },
    thinker: { ...thinker, generate },
    mechanic: createMechanic({ config, stateDir: shiftDir, log, env }),
  });
  let skipped = Number(hoursLater) * HOUR;
  const now = () => Date.now() + skipped;
  const pr = command.startsWith('once --pr') ? 7 : null;
  await shift(root, world, { config: { tirion }, run: { command, pr, connect, now, sleep: async (ms) => { skipped += ms; } } });
}

/**
 * A launcher. The fake Tirion behind it is in no job and no process group of ours, so it outlives a killed night on
 * every system. Notes which earlier ones are still editing when it starts.
 */
async function tirion([hangs, record, ...args]) {
  const mode = modeOf(args);
  const editors = editorsIn(record);
  const child = spawn(process.execPath, [FAKE, mode === hangs ? 'hang' : 'work', record, ...args], { detached: true, stdio: 'inherit', windowsHide: true });
  addLine(`${record}.started`, { pid: child.pid, mode, editors });
  [process.exitCode] = await once(child, 'exit');
  addLine(`${record}.ended`, child.pid);
}

function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'redeye resume '));
  const record = join(root, 'tirions.jsonl');
  const tirions = (mode) => linesOf(record).filter(({ args }) => modeOf(args) === mode);
  // Omega encrypts its session store. With a key of their own the tests leave the home folder alone.
  const env = { ...process.env, OMEGA_STORE_KEY: randomBytes(32).toString('base64') };
  const nights = [];
  const isRunning = ({ exitCode, signalCode }) => exitCode === null && signalCode === null;
  async function pullPlug(child) {
    child.kill('SIGKILL');
    await once(child, 'exit');
  }
  t.after(async () => {
    // The night first, or it would start another Tirion.
    await Promise.all(nights.filter(isRunning).map(pullPlug));
    const left = atWork(record).map(({ pid }) => pid);
    left.forEach((pid) => signal(pid, 'SIGKILL'));
    // Their launchers write one more line, which must not land in a folder that is being removed.
    const ended = () => linesOf(`${record}.ended`);
    for (let wait = 0; wait < 200 && !left.every((pid) => ended().includes(pid)); wait += 1) await sleep(25);
    rmSync(root, { recursive: true, force: true, maxRetries: 10 });
  });
  function start(command, hangs, hoursLater = 0) {
    const child = spawn(process.execPath, [SELF, 'night', root, command, hangs, String(hoursLater)], { env, stdio: ['ignore', 'ignore', 'inherit'] });
    nights.push(child);
    return child;
  }
  const state = () => readJson(join(root, 'state', 'shift.json'));

  /** Kills the night while a Tirion in this mode works, and resolves to the shift it leaves behind. */
  async function killWhile(mode, command) {
    const earlier = tirions(mode).length;
    const child = start(command, mode);
    while (tirions(mode).length === earlier) {
      assert.ok(isRunning(child), 'the night ended before it called Tirion');
      await sleep(25);
    }
    await pullPlug(child);
    assert.ok(signal(tirions(mode).at(-1).pid, 0), 'Tirion outlives the night');
    return state().shift;
  }
  async function finish(command, hoursLater) {
    const [exitCode] = await once(start(command, 'nothing', hoursLater), 'exit');
    assert.equal(exitCode, 0);
  }

  /** How many nights found a Tirion that still edited, and ended it. */
  function reaped() {
    const logs = readdirSync(join(root, 'runs')).filter((name) => name.endsWith('.jsonl'));
    return logs.flatMap((name) => readEvents(join(root, 'runs', name))).filter(({ event }) => event === 'leftovers-ended').length;
  }

  /** One landed flight with one repair and one fix PR, and never two Tirions that edit at a time. */
  function assertLanded(runs) {
    const { shift: done, flights } = state();
    assert.notEqual(done.finishedAt, null);
    assert.equal(done.headline, JSON.parse(NEWS).headline);
    assert.deepEqual(flights.map(({ result }) => [result.status, result.repairs.length]), [['landed', 1]]);
    assert.equal(Object.keys(readJson(join(root, 'fix-prs.json'))).length, 1);
    assert.equal(createWorld(root).named('push').length, 1);
    assert.equal(tirions(REPAIRS).length, runs);
    assert.equal(reaped(), runs - 1, 'every killed repair leaves one behind');
    assert.deepEqual(linesOf(`${record}.started`).flatMap(({ editors }) => editors), []);
    assert.deepEqual(editorsIn(record), []);
  }
  return { root, tirions, state, killWhile, finish, assertLanded };
}

function defineTests() {
  for (const command of ['once --pr 7', 'watch']) {
    test(`${command}, killed while the Navigator works and twice while Tirion repairs, goes on and lands`, { timeout: TIMEOUT_MS }, async (t) => {
      const { root, tirions, state, killWhile, finish, assertLanded } = setup(t);
      const { runId } = await killWhile(THINKS, command);
      assert.equal(tirions(REPAIRS).length, 0);
      await killWhile(REPAIRS, command);
      await killWhile(REPAIRS, command);
      await finish(command);
      assertLanded(3);
      const { shift: done, flights: [{ result }] } = state();
      assert.deepEqual([done.runId, done.restarts, result.resumes], [runId, 3, 3]);
      // Cut off, asked again, and then remembered. The Reviewer and the Announcer think once each.
      assert.equal(tirions(THINKS).length, 4);
      assert.equal(createWorld(root).named('navigate').length, 1);
      const [first, ...later] = tirions(REPAIRS).map(({ order }) => /^The previous run was interrupted\./.test(order));
      assert.deepEqual([first, later], [false, [true, true]]);
    });
  }

  for (const [first, mode, next, hoursLater] of [
    ['watch', REPAIRS, 'watch', 9], ['once --pr 7', REPAIRS, 'watch', 0], ['watch', THINKS, 'watch', 9],
  ]) {
    test(`${first}, killed in mode ${mode} and followed by ${next} ${hoursLater} hours later, is closed before a new shift lands`, { timeout: TIMEOUT_MS }, async (t) => {
      const { root, tirions, state, killWhile, finish, assertLanded } = setup(t);
      const { runId } = await killWhile(mode, first);
      await finish(next, hoursLater);
      assertLanded(mode === REPAIRS ? 2 : 1);
      assert.notEqual(state().shift.runId, runId);
      assert.equal(readdirSync(join(root, 'state', 'shifts')).length, 2);
      const old = readJson(join(root, 'runs', `${runId}-summary.json`));
      assert.notEqual(old.shift.finishedAt, null);
      assert.equal(old.shift.headline, JSON.parse(NEWS).headline);
      assert.deepEqual(old.results.map(({ status }) => status), ['diverted']);
      assert.doesNotMatch(tirions(REPAIRS).at(-1).order, /interrupted/);
    });
  }
}

if (role === 'night') await night(rest);
else if (role === 'tirion') await tirion(rest);
else defineTests();
