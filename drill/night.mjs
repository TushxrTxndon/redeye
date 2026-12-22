// One process of Redeye, the one that gets killed. It works in the folder of the flight, where it is started.
// It runs the real command `once`. Only GitHub and SonarQube are replaced, where Redeye would leave this computer.
import { appendFileSync, writeFileSync } from 'node:fs';
import { run } from '../src/exec.mjs';
import { main } from '../src/index.mjs';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathsOf, readPlan } from './folder.mjs';
import { gh } from './github.mjs';
import { fetchSonar } from './sonar.mjs';

const SLOW_MS = 700;
const LONGEST_HOLD_MS = 180_000;
const FORGOTTEN = 3;

/** Stands still for good, without giving anything else in this process a turn. */
function freeze() {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, LONGEST_HOLD_MS);
  // The drill itself must be gone.
  process.exit(FORGOTTEN);
}

/**
 * Notes which step makes which calls outside this process, and stands still in the step the plan names: after the
 * planned number of calls, when their effect is out in the world but Redeye has not saved the answer yet.
 */
export function createWatcher({ root, plan, stop = freeze, wait = sleep }) {
  const { calls, held } = pathsOf(root);
  let step = null;
  let made = 0;

  function holdIfPlanned() {
    if (!plan.hold || plan.hold.tirion || plan.hold.step !== step || made !== plan.hold.calls) return;
    writeFileSync(held, JSON.stringify({ step, pid: process.pid, at: new Date().toISOString() }));
    stop();
  }

  /** Redeye prints every line of its log right after it is on disk. */
  function seeLine(line) {
    const [, agent, event] = String(line).split(' ');
    if (event === 'step-done') step = null;
    if (event !== 'step-start') return;
    step = agent;
    made = 0;
    holdIfPlanned();
  }

  async function outside(program, call) {
    if (plan.slow) await wait(SLOW_MS);
    try {
      return await call();
    } finally {
      made += 1;
      appendFileSync(calls, `${JSON.stringify({ step, program })}\n`);
      holdIfPlanned();
    }
  }

  return { seeLine, outside };
}

async function fly(root) {
  // A process that is killed cannot leave this note, so the note tells the two apart.
  process.on('exit', (code) => writeFileSync(pathsOf(root).end(process.pid), JSON.stringify({ code, at: new Date().toISOString() })));
  const { seeLine, outside } = createWatcher({ root, plan: readPlan(root) });
  const print = console.log;
  console.log = (line) => {
    print(line);
    seeLine(line);
  };
  globalThis.fetch = (address) => outside('sonarqube', () => fetchSonar(root, address));
  const runProgram = (program, args, options) =>
    outside(program, () => (program === 'gh' ? gh(root, args, options?.input) : run(program, args, options)));
  process.exitCode = await main(['once'], { file: pathsOf(root).config, run: runProgram });
}

if (import.meta.main ?? process.argv[1] === import.meta.filename) {
  await fly(process.cwd());
}
