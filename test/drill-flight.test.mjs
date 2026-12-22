import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, test } from 'node:test';
import { readSession } from '../drill/by-hand.mjs';
import { judgeKill } from '../drill/checks.mjs';
import { flyClean } from '../drill/drill.mjs';
import { killAt } from '../drill/flight.mjs';
import { main } from '../drill/index.mjs';
import { readRecord } from '../drill/record.mjs';
import { prepare } from '../drill/sample.mjs';

// Whether Redeye survives is the drill's to find out, not this test's to demand: these tests hold for either answer,
// and check that the drill's answer fits what is on disk.
const KILLED = 'The process was really killed';
const TIDY = 'Nothing was left behind';
// Windows has no signals: a process that another one ends just gets exit code 1. Only its parent can be told "SIGKILL".
const ENDED_FROM_OUTSIDE = process.platform === 'win32' ? { code: 1, signal: null } : { code: null, signal: 'SIGKILL' };

function createHome(t) {
  const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'redeye drill home ')));
  t.after(() => rmSync(home, { recursive: true, force: true, maxRetries: 10 }));
  const said = [];
  const print = (text) => said.push(text);
  return { home, said, print };
}

function readReceipt(home) {
  return JSON.parse(readFileSync(join(home, 'drill-receipt.json'), 'utf8'));
}

const resultOf = (kill, wanted) => kill.checks.find(({ name }) => name === wanted).passed;
const folderIn = (said) => said.join('\n').match(/Folder: +(.+)/)[1];

/** The exit code, the verdict, the checks and the kept folder have to tell the same story. */
function assertConsistent(t, { home, said, code }) {
  assert.ok(existsSync(join(home, 'drill-receipt.json')), said.at(-1));
  const receipt = readReceipt(home);
  const passed = receipt.kills.every(({ checks }) => checks.every((check) => check.passed));
  assert.deepEqual([code, receipt.passed], [passed ? 0 : 1, passed]);
  const folder = folderIn(said);
  assert.equal(existsSync(folder), !passed);
  t.after(() => rmSync(folder, { recursive: true, force: true, maxRetries: 10 }));
  if (!passed) t.diagnostic(`Redeye did not survive: ${receipt.verdict}`);
  for (const kill of receipt.kills) {
    assert.equal(kill.status === 'landed', resultOf(kill, 'The flight ended like the clean one'));
    assert.equal(resultOf(kill, TIDY), true);
  }
  return receipt;
}

// All at once, and the clean flight of the first test serves the others too: they only read how it ended.
describe('the drill with real flights', { concurrency: true }, () => {
  const shared = Promise.withResolvers();
  shared.promise.catch(() => {});
  const flyFirst = () => shared.promise;

  test('by default the flight is killed while Tirion is at work', async (t) => {
    const { home, said, print } = createHome(t);
    const flyAndShare = (...args) => {
      const flight = flyClean(...args);
      shared.resolve(flight);
      return flight;
    };
    const code = await main([], { home, print, flyFirst: flyAndShare });
    shared.reject(new Error('there was no clean flight to share'));
    const { kills: [kill, ...others], clean, versions, standIns } = assertConsistent(t, { home, said, code });
    assert.equal(others.length, 0);
    assert.equal(clean.steps.find(({ step }) => step === kill.step).tirion, true);
    assert.deepEqual([resultOf(kill, KILLED), kill.signal, kill.cut], [true, 'SIGKILL', [kill.step]]);
    assert.notEqual(kill.pid, kill.restartPid);
    assert.deepEqual(standIns, ['GitHub', 'SonarQube', 'Tirion']);
    assert.match(versions.omega, /^\d+\.\d+\.\d+/);
  });

  test('a flight that ends before the drill can kill it is not taken for a killed one', async (t) => {
    const { home } = createHome(t);
    const root = await prepare(home, 'flight');
    const kill = await killAt(root, { step: 'no-such-step', tirion: false, calls: 1 });
    const record = await readRecord(root);
    assert.deepEqual([kill.reached, kill.byItself, kill.code, record.status], [false, true, 0, 'landed']);
    assert.deepEqual([record.fixes, record.comments, record.commits], [1, 1, 1]);
    const [first] = judgeKill({ kill, before: record, next: record, final: record, clean: record, leftovers: [], lastWords: '' });
    assert.equal(first.passed, false);
  });

  test('a step that does not exist is refused, and leaves no folder', async (t) => {
    const { home, said, print } = createHome(t);
    assert.equal(await main(['--at', 'no-such-step'], { home, print, flyFirst }), 1);
    assert.match(said.at(-1), /no step called "no-such-step"/);
    assert.equal(existsSync(folderIn(said)), false);
    assert.equal(existsSync(join(home, 'drill-receipt.json')), false);
  });

  test('a flight stopped by hand is gone on with by the same command', async (t) => {
    const { home, said } = createHome(t);
    let stopped = false;
    const print = (text) => {
      said.push(text);
      // The person ends the process the drill has named, as soon as it is in its second step.
      const [, pid] = said.join('\n').match(/end process (\d+)/) ?? [];
      if (stopped || !pid || !/inspector-rerun$/.test(text)) return;
      stopped = true;
      process.kill(Number(pid), 'SIGKILL');
    };
    const drill = () => main(['--by-hand'], { home, print, flyFirst, slow: false });
    // The drill's own exit code is the same everywhere. If it is another, the last line says why.
    assert.equal(await drill(), 130, said.at(-1));
    const { root, stops } = readSession(home);
    assert.equal(dirname(root), folderIn(said));
    assert.deepEqual(stops.map(({ kill }) => kill.step), ['inspector-rerun']);
    const { code: exitCode, signal, byItself } = stops[0].kill;
    assert.deepEqual({ code: exitCode, signal, byItself }, { ...ENDED_FROM_OUTSIDE, byItself: false });
    assert.equal(existsSync(join(home, 'drill-receipt.json')), false);

    const code = await drill();
    const { kills } = assertConsistent(t, { home, said, code });
    assert.deepEqual(kills.map(({ step }) => step), ['inspector-rerun']);
    assert.equal(resultOf(kills[0], KILLED), true);
    assert.equal(readSession(home), null);
  });
});
