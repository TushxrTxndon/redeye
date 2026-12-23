import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { longestNight } from '../blackbox/night.mjs';
import { pathsOf } from '../drill/folder.mjs';
import { readRecord } from '../drill/record.mjs';
import { readNights } from '../nightdesk/nights.mjs';
import { parseArguments as parseRedeye } from '../src/index.mjs';
import { readEvents } from '../src/log.mjs';
import { main, parseArguments } from '../watchman/index.mjs';
import { configOf, createClock, createWorld, shift } from './fixtures/fake-world.mjs';

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const RUN_ID = '20261221-163000-abcd';
const LOG = `${RUN_ID}-watchman.jsonl`;

function folder(t) {
  const root = mkdtempSync(join(tmpdir(), 'redeye watchman '));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  return root;
}

/** A watchman in a world without real time. Each of `lives` is what one child does; the last one repeats. */
function setup(t, lives, { hours = 3 } = {}) {
  const root = folder(t);
  const file = join(root, 'redeye.config.json');
  writeFileSync(file, JSON.stringify(configOf(root)));
  for (const name of ['state', 'runs']) mkdirSync(join(root, name));
  const clock = createClock();
  const signals = new EventEmitter();
  const iso = (ms = clock.now()) => new Date(ms).toISOString();
  const said = [];
  const started = [];
  const kills = [];
  let due = [];

  const log = (agent, event, data) =>
    appendFileSync(join(root, 'runs', `${RUN_ID}.jsonl`), `${JSON.stringify({ at: iso(), runId: RUN_ID, agent, event, ...data })}\n`);
  let saved = null;
  const save = (change) => {
    saved = { ...saved, ...change };
    writeFileSync(join(root, 'state', 'shift.json'), JSON.stringify({ shift: saved, flights: [] }));
  };

  function createChild(live) {
    const child = Object.assign(new EventEmitter(), { pid: 99 + started.length });
    let isGone = false;
    const exit = (code, signal = null) => {
      isGone = true;
      process.nextTick(() => child.emit('exit', code, signal));
    };
    child.kill = (signal) => {
      if (isGone) return false;
      kills.push({ pid: child.pid, signal, at: clock.now() });
      if (signal === 'SIGKILL') exit(null, signal);
      return true;
    };
    const after = (ms, act) => due.push({ at: clock.now() + ms, act: () => { if (!isGone) act(); } });
    live({
      after,
      exit,
      open() {
        if (saved) save({ restarts: saved.restarts + 1 });
        else save({ runId: RUN_ID, startedAt: iso(), endsAt: iso(clock.now() + hours * HOUR), finishedAt: null, restarts: 0 });
        log('tower', saved.restarts > 0 ? 'shift-resume' : 'shift-start');
      },
      step: (name = 'mechanic-repair', flight = 'pr7-aaaaaaaa') => log(name, 'step-start', { flight }),
      tirion: (event, flight) => log('mechanic', event, { flight }),
      stepDone: (name = 'mechanic-repair') => log(name, 'step-done', { flight: 'pr7-aaaaaaaa' }),
      close: () => save({ finishedAt: iso() }),
    });
    return child;
  }

  const options = {
    env: { MARK: 'same' }, file, signals, now: clock.now,
    print: (line) => said.push(line),
    random: (max) => Math.floor(max / 2),
    spawn(program, args, { env, stdio }) {
      const live = lives[Math.min(started.length, lives.length - 1)];
      started.push({ program, args, env, stdio, at: clock.now() });
      return createChild(live);
    },
    async sleep(ms, _, { signal }) {
      const until = clock.now() + ms;
      for (;;) {
        signal.throwIfAborted();
        const next = due.toSorted((a, b) => a.at - b.at).find(({ at }) => at <= until);
        if (!next) break;
        due = due.filter((entry) => entry !== next);
        clock.advance(Math.max(0, next.at - clock.now()));
        next.act();
        await new Promise(setImmediate);
      }
      clock.advance(until - clock.now());
    },
  };
  const later = (ms, act) => due.push({ at: clock.now() + ms, act });
  const diary = () => readEvents(join(root, 'runs', LOG));
  const named = (name) => diary().filter(({ event }) => event === name);
  const pauses = () => started.slice(1).map(({ at }, index) => at - started[index].at);
  return { root, clock, signals, said, started, kills, save, iso, later, diary, named, pauses, start: (argv = []) => main(argv, { ...options }) };
}

/** Opens the shift after two seconds and ends as told. */
const crashes = (after, code = 1) => (child) => {
  child.after(2 * SECOND, child.open);
  child.after(after, () => child.exit(code));
};
const ends = (child) => {
  child.after(2 * SECOND, child.open);
  child.after(5 * SECOND, () => { child.close(); child.exit(0); });
};
/** A whole night in which a step is always running. */
const fliesOn = (flight) => (child) => {
  child.after(2 * SECOND, child.open);
  child.after(10 * SECOND, () => child.step('mechanic-repair', flight));
  child.after(3 * HOUR, () => { child.close(); child.exit(0); });
};
const flies = fliesOn('pr7-aaaaaaaa');

test('only --plug with a small number is understood, and --during repair with it', async (t) => {
  assert.deepEqual(parseArguments([]), { plug: 0, during: null });
  assert.deepEqual(parseArguments(['--plug', '3']), { plug: 3, during: null });
  assert.deepEqual(parseArguments(['--plug', '3', '--during', 'repair']), { plug: 3, during: 'repair' });
  const wrong = [
    ['3'], ['--plug'], ['--plug', '0'], ['--plug', '1x'], ['--plug', '10'], ['--fast'],
    ['--during', 'repair'], ['--plug', '3', '--during'], ['--plug', '3', '--during', 'review'], ['--plug', '3', '--during', ''],
  ];
  for (const argv of wrong) {
    assert.equal(parseArguments(argv), null, argv.join(' '));
  }
  const { said, started, start } = setup(t, [ends]);
  assert.equal(await start(['--fast']), 2);
  assert.match(said[0], /^Usage/);
  assert.equal(started.length, 0);
});

test('a night that ends by itself is watched once', async (t) => {
  const { root, started, signals, diary, start } = setup(t, [ends]);
  assert.equal(await start(), 0);
  assert.deepEqual(started.map(({ program, args, env }) => [program, args, env]), [
    [process.execPath, [join(import.meta.dirname, '..', 'src', 'index.mjs'), 'watch'], { MARK: 'same' }],
  ]);
  assert.deepEqual(started[0].stdio, ['ignore', 'inherit', 'inherit']);
  assert.deepEqual(diary().map(({ event }) => event), ['started', 'ended', 'done']);
  const [first, ended, done] = diary();
  assert.deepEqual([first.pid, first.runId, ended.code, ended.signal, ended.planned, done.code], [100, RUN_ID, 0, null, false, 0]);
  assert.deepEqual(readdirSync(join(root, 'runs')).sort((a, b) => a.length - b.length), [`${RUN_ID}.jsonl`, LOG]);
  assert.equal(signals.listenerCount('SIGINT') + signals.listenerCount('SIGTERM'), 0);
});

test('a night that dies is started again, after longer and longer pauses', async (t) => {
  const { started, named, pauses, start } = setup(t, [...Array(7).fill(crashes(10 * SECOND)), ends]);
  assert.equal(await start(), 0);
  assert.deepEqual(pauses().map((ms) => ms / SECOND - 10), [10, 30, 60, 120, 300, 600, 600]);
  assert.deepEqual([started[0].args.slice(1), started[1].args.slice(1)], [['watch'], ['watch', '--go-on']]);
  assert.deepEqual([named('started').length, named('restarted').length, named('ended').length], [1, 7, 8]);
});

test('the pause starts small again after thirty minutes', async (t) => {
  const { pauses, start } = setup(t, [crashes(10 * SECOND), crashes(10 * SECOND), crashes(30 * MINUTE), crashes(10 * SECOND), ends]);
  assert.equal(await start(), 0);
  assert.deepEqual(pauses().map((ms) => ms / SECOND), [20, 40, 30 * 60 + 10, 40]);
});

test('a child that somebody else killed is an accident, and started again', async (t) => {
  const killed = (child) => {
    child.after(2 * SECOND, child.open);
    child.after(10 * SECOND, () => child.exit(null, 'SIGKILL'));
  };
  const { named, kills, start } = setup(t, [killed, ends]);
  assert.equal(await start(), 0);
  const [{ code, signal, planned }] = named('ended');
  assert.deepEqual([code, signal, planned, kills], [null, 'SIGKILL', false, []]);
});

test('three children in a row that never open a shift are enough', async (t) => {
  const refuses = (child) => child.after(SECOND, () => child.exit(7));
  const { root, started, said, start } = setup(t, [refuses]);
  assert.equal(await start(), 7);
  assert.equal(started.length, 3);
  assert.ok(started.every(({ args }) => args.length === 2), 'there is no shift to go on with');
  assert.match(said.at(-1), /done .*did not open a shift, 3 times in a row/);
  assert.deepEqual(readdirSync(join(root, 'runs')), []);
});

test('an outage does not cost a night that has begun', async (t) => {
  const refuses = (child) => child.after(SECOND, () => child.exit(7));
  const recovers = (child) => child.after(SECOND, () => { child.open(); child.close(); child.exit(0); });
  const outage = setup(t, [crashes(5 * SECOND), refuses, refuses, refuses, refuses, recovers]);
  assert.equal(await outage.start(), 0);
  assert.equal(outage.started.length, 6);

  const forGood = setup(t, [crashes(5 * SECOND), refuses]);
  assert.equal(await forGood.start(), 7);
  const lasted = forGood.started.at(-1).at - forGood.started[0].at;
  assert.ok(lasted >= 2.8 * HOUR && lasted < 3.5 * HOUR, 'given up after the hours of the night, and not before');
});

test('a shift that is on disk already does not count as opened, and a night that is over is not written to', async (t) => {
  const { save, iso, started, root, start } = setup(t, [(child) => child.after(SECOND, () => child.exit(1))]);
  save({ runId: RUN_ID, startedAt: iso(), endsAt: iso(), finishedAt: iso(), restarts: 0 });
  assert.equal(await start(), 1);
  assert.equal(started.length, 3);
  assert.deepEqual(readdirSync(join(root, 'runs')), []);
});

test('a config that cannot be read is told by the child, not by a crash of the watchman', async (t) => {
  const { root, start } = setup(t, [(child) => child.after(SECOND, () => child.exit(1))]);
  writeFileSync(join(root, 'redeye.config.json'), '{');
  assert.equal(await start(), 1);
});

test('a program that cannot be started counts as a child that ended', async (t) => {
  const { root, clock } = setup(t, []);
  const spawnNothing = () => {
    const child = Object.assign(new EventEmitter(), { kill: () => false });
    process.nextTick(() => child.emit('error', new Error('ENOENT')));
    return child;
  };
  const sleep = async (ms, _, { signal }) => {
    await new Promise(setImmediate);
    signal.throwIfAborted();
    clock.advance(ms);
  };
  const code = await main([], { env: {}, file: join(root, 'none.json'), print() {}, spawn: spawnNothing, sleep, now: clock.now, signals: new EventEmitter() });
  assert.equal(code, 1);
});

test('the real command with no config is refused three times', { timeout: 120_000 }, async (t) => {
  const root = folder(t);
  // An empty folder: there is no config in it that could start a real night.
  const inside = (program, args, options) => spawn(program, args, { ...options, cwd: root, stdio: 'ignore' });
  const sleep = async (ms, _, { signal }) => {
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    signal.throwIfAborted();
  };
  const said = [];
  const code = await main([], {
    env: process.env, file: join(root, 'redeye.config.json'), print: (line) => said.push(line), spawn: inside, sleep, signals: new EventEmitter(),
  });
  assert.equal(code, 1);
  assert.equal(said.filter((line) => / watchman ended /.test(line)).length, 3);
});

test('Ctrl+C ends the child and starts nothing', async (t) => {
  const listens = (child) => {
    child.after(2 * SECOND, child.open);
    child.after(61 * SECOND, () => child.exit(130));
  };
  const deaf = (child) => child.after(2 * SECOND, child.open);
  for (const [live, signal, wanted] of [[listens, 'SIGINT', []], [deaf, 'SIGINT', ['SIGKILL']], [deaf, 'SIGTERM', ['SIGTERM', 'SIGKILL']]]) {
    const { signals, started, kills, later, named, start } = setup(t, [live]);
    later(MINUTE, () => signals.emit(signal, signal));
    assert.equal(await start(['--plug', '2']), 130);
    assert.equal(started.length, 1);
    assert.deepEqual(kills.map((kill) => kill.signal), wanted);
    assert.equal(named('ended')[0].planned, true);
    assert.match(named('done')[0].why, /stopped by hand/);
    assert.deepEqual(named('skipped').map(({ why }) => why), ['stopped by hand', 'stopped by hand']);
  }
});

test('Ctrl+C during a pause starts nothing either', async (t) => {
  const { signals, started, later, start } = setup(t, [crashes(10 * SECOND)]);
  later(15 * SECOND, () => signals.emit('SIGINT', 'SIGINT'));
  assert.equal(await start(), 130);
  assert.equal(started.length, 1);
});

test('the plug is pulled at the moments written down before, and the child is started again at once', async (t) => {
  const flights = ['pr7-aaaaaaaa', 'pr8-aaaaaaaa', 'pr9-aaaaaaaa'];
  const { clock, started, kills, diary, named, pauses, start } = setup(t, [...flights.map(fliesOn), flies]);
  const begin = clock.now();
  assert.equal(await start(['--plug', '3']), 0);
  const events = diary().map(({ event }) => event);
  assert.ok(events.indexOf('planned') < events.indexOf('killed'));
  const [{ kills: planned }] = named('planned');
  assert.equal(planned.length, 3);
  for (const at of planned) assert.ok(Date.parse(at) >= begin && Date.parse(at) <= begin + HOUR + 2 * SECOND, at);
  assert.deepEqual(kills.map(({ pid, signal }) => [pid, signal]), [[100, 'SIGKILL'], [101, 'SIGKILL'], [102, 'SIGKILL']]);
  assert.deepEqual(named('killed').map(({ pid, flight, step, plannedAt }) => [pid, flight, step, plannedAt]), planned.map((at, index) =>
    [100 + index, flights[index], 'mechanic-repair', at]));
  assert.ok(named('killed').every((line) => !('during' in line)), 'nobody asked for a repair');
  assert.deepEqual(started.slice(1).map(({ at }) => at), kills.map(({ at }) => at), 'no pause');
  assert.deepEqual(named('ended').map(({ planned: isPlanned }) => isPlanned), [true, true, true, false]);
  // All three were due at once: the step that the killed child left open in the log is not one that runs.
  assert.ok(pauses().slice(1).every((ms) => ms >= 10 * SECOND));
  assert.equal(named('skipped').length, 0);
});

test('a flight is killed once, and the next kill waits for another flight', async (t) => {
  const goesOn = (child) => {
    child.after(2 * SECOND, child.open);
    child.after(10 * SECOND, child.step);
    child.after(5 * MINUTE, child.stepDone);
    child.after(6 * MINUTE, () => child.step('inspector-head', 'pr8-aaaaaaaa'));
  };
  const { started, kills, named, start } = setup(t, [flies, goesOn, fliesOn('pr8-aaaaaaaa')]);
  assert.equal(await start(['--plug', '3']), 0);
  assert.deepEqual(named('killed').map(({ flight, step }) => [flight, step]), [['pr7-aaaaaaaa', 'mechanic-repair'], ['pr8-aaaaaaaa', 'inspector-head']]);
  assert.ok(kills[1].at >= started[1].at + 6 * MINUTE);
  assert.deepEqual(named('skipped').map(({ plannedAt }) => plannedAt), named('planned')[0].kills.slice(2));
});

test('with --during repair a kill waits until Tirion has been at work for five seconds', async (t) => {
  const [first, second, third] = ['pr7-aaaaaaaa', 'pr8-aaaaaaaa', 'pr9-aaaaaaaa'];
  /** Tirion begins one second after its step does. */
  const repairs = (child, from, seconds, flight) => {
    child.after(from, () => child.step('mechanic-repair', flight));
    child.after(from + SECOND, () => child.tirion('start', flight));
    child.after(from + (1 + seconds) * SECOND, () => child.tirion('finish', flight));
  };
  const lives = [(child) => {
    child.after(2 * SECOND, child.open);
    child.after(100 * MINUTE, () => child.step('inspector-head', first));
    repairs(child, 105 * MINUTE, 3, first);
    repairs(child, 110 * MINUTE, 60, first);
  }, (child) => {
    child.after(2 * SECOND, child.open);
    repairs(child, 10 * SECOND, 60, first);
    repairs(child, 2 * MINUTE, 60, second);
  }, (child) => {
    child.after(2 * SECOND, child.open);
    child.after(10 * SECOND, () => child.step('inspector-head', third));
    child.after(10 * MINUTE, () => { child.close(); child.exit(0); });
  }];
  const { started, kills, named, start } = setup(t, lives);
  assert.equal(await start(['--plug', '3', '--during', 'repair']), 0);
  for (const at of named('planned')[0].kills) assert.ok(Date.parse(at) <= started[0].at + HOUR + 2 * SECOND, `${at} is in the first third`);
  assert.deepEqual(named('killed').map(({ flight, step, during }) => [flight, step, during]), [
    [first, 'mechanic-repair', 'repair'], [second, 'mechanic-repair', 'repair'],
  ]);
  const begun = [started[0].at + 110 * MINUTE + SECOND, started[1].at + 2 * MINUTE + SECOND];
  for (const [index, { at }] of kills.entries()) {
    assert.ok(at >= begun[index] + 5 * SECOND && at <= begun[index] + 7 * SECOND, `kill ${index + 1}`);
  }
  assert.equal(named('skipped').length, 1);
  assert.match(named('skipped')[0].why, /no repair/);
});

test('a kill waits for a step, and is skipped when none comes', async (t) => {
  const rests = (child) => {
    child.after(2 * SECOND, child.open);
    child.after(10 * SECOND, child.step);
    child.after(20 * SECOND, child.stepDone);
    child.after(10 * MINUTE, () => child.step('reviewer'));
    child.after(11 * MINUTE, () => child.stepDone('reviewer'));
    child.after(25 * MINUTE, () => { child.close(); child.exit(0); });
  };
  const quiet = (child) => {
    child.after(2 * SECOND, child.open);
    child.after(10 * MINUTE, () => { child.close(); child.exit(0); });
  };
  const { clock, kills, named, start } = setup(t, [rests, quiet], { hours: 0.5 });
  const begin = clock.now();
  assert.equal(await start(['--plug', '2']), 0);
  assert.equal(kills.length, 1);
  assert.ok(kills[0].at >= begin + 10 * MINUTE);
  assert.equal(named('killed')[0].step, 'reviewer');
  assert.deepEqual(named('skipped').map(({ plannedAt }) => plannedAt), named('planned')[0].kills.slice(1));
  assert.match(named('skipped')[0].why, /no step/);
});

test('no plug is pulled in a night that is past its first third, or after its hours', async (t) => {
  const old = setup(t, [flies]);
  old.save({ runId: RUN_ID, startedAt: old.iso(old.clock.now() - 2 * HOUR), endsAt: old.iso(old.clock.now() + HOUR), finishedAt: null, restarts: 0 });
  assert.equal(await old.start(['--plug', '3']), 0);
  assert.deepEqual([old.kills, old.named('planned').length, old.named('skipped')[0].kills], [[], 0, 3]);

  const late = (child) => {
    child.after(2 * SECOND, child.open);
    child.after(13 * MINUTE, child.step);
    child.after(15 * MINUTE, () => { child.close(); child.exit(0); });
  };
  const over = setup(t, [late], { hours: 0.2 });
  assert.equal(await over.start(['--plug', '1']), 0);
  assert.deepEqual([over.kills, over.named('skipped').length], [[], 1]);
});

test('after the hours the night is closed by a child that starts no second one', async (t) => {
  const closes = (child) => child.after(SECOND, () => { child.close(); child.exit(0); });
  const { started, named, start } = setup(t, [crashes(3 * HOUR + MINUTE), closes]);
  assert.equal(await start(), 0);
  assert.deepEqual(started.map(({ args }) => args.slice(1)), [['watch'], ['watch', '--go-on']]);
  assert.equal(named('done').length, 1);
});

test('watch --go-on is understood, and nothing like it', () => {
  assert.deepEqual(parseRedeye(['watch', '--go-on']), { command: 'watch', pr: null, goOn: true });
  for (const argv of [['once', '--go-on'], ['watch', '--go-on', '1'], ['report', '--go-on']]) assert.equal(parseRedeye(argv), null);
});

test('watch --go-on goes on with an open shift, closes an overdue one and never starts one', async (t) => {
  const root = folder(t);
  const world = createWorld(root);
  const clock = createClock();
  const saved = () => JSON.parse(readFileSync(join(root, 'state', 'shift.json'), 'utf8')).shift;
  const watch = (run) => shift(root, world, { run: { command: 'watch', now: clock.now, sleep: clock.sleep, ...run } });
  const dies = async () => { throw new Error('killed'); };

  await assert.rejects(watch({ goOn: true }), /no shift to go on with/);
  assert.ok(!existsSync(join(root, 'state', 'shift.json')));

  await assert.rejects(watch({ sleep: dies }), /killed/);
  const { runId } = saved();
  await assert.rejects(watch({ goOn: true, sleep: dies }), /killed/);
  assert.deepEqual([saved().runId, saved().restarts, saved().finishedAt], [runId, 1, null]);

  clock.advance(7 * HOUR);
  const { reached, report } = await watch({ goOn: true });
  assert.deepEqual([reached, report], [true, join(root, 'runs', `${runId}-report.html`)]);
  assert.equal(saved().runId, runId);
  assert.notEqual(saved().finishedAt, null);

  const before = saved();
  await watch({ goOn: true });
  assert.deepEqual(saved(), before);
  assert.equal(readdirSync(join(root, 'state', 'shifts')).length, 1);
});

test('nobody takes the file of the watchman for the log of a night', async (t) => {
  const root = folder(t);
  const { runs, github } = pathsOf(root);
  mkdirSync(runs);
  writeFileSync(github, JSON.stringify({ prs: [], comments: [] }));
  const line = (at, agent, event) => `${JSON.stringify({ at, runId: RUN_ID, agent, event })}\n`;
  writeFileSync(join(runs, `${RUN_ID}.jsonl`), line('2026-12-21T16:30:02Z', 'tower', 'shift-start'));
  // Longer than the night itself.
  writeFileSync(join(runs, LOG), line('2026-12-21T16:30:00Z', 'watchman', 'started') + line('2026-12-21T23:30:00Z', 'watchman', 'done'));
  writeFileSync(join(runs, `${RUN_ID}-summary.json`), JSON.stringify({ shift: { runId: RUN_ID }, results: [] }));

  assert.equal(longestNight(runs).runId, RUN_ID);
  assert.deepEqual(readNights(runs).map(({ runId, events }) => [runId, events.length]), [[RUN_ID, 1]]);
  const { shifts, events } = await readRecord(root);
  assert.deepEqual([shifts, events.length], [1, 1]);
});
