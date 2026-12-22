import { spawn } from 'node:child_process';
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { pathsOf, writePlan } from './folder.mjs';
import { descendantsOf, listProcesses } from './processes.mjs';
import { readEnd } from './record.mjs';

const NIGHT = fileURLToPath(new URL('night.mjs', import.meta.url));
const POLL_MS = 25;
const MINUTE_MS = 60_000;
// Long enough for the installed Tirion to have read the order and to be at work.
const INTO_THE_REPAIR_MS = 3000;
const TIRION_START_MS = 30_000;
const PRIVATE = /token|secret|password|^(?:redeye|git|node_test)_/i;

const running = new Set();
const now = () => new Date().toISOString();

/** Our environment without anything that could change the drill or that a drill has no business knowing. */
export function nightEnv(root, env = process.env) {
  const passed = Object.entries(env).filter(([name]) => !PRIVATE.test(name));
  // Omega encrypts its session store with a key from its home folder. The drill gets a home of its own.
  return { ...Object.fromEntries(passed), OMEGA_HOME: pathsOf(root).omega };
}

/** Starts one process of Redeye on the flight in `root`. `ended` resolves once it is gone. */
export function launch(root, { onLine = () => {}, minutes = 5 } = {}) {
  // It finds the flight by its working folder. The argument is for us, to tell our own processes by their command line.
  const child = spawn(process.execPath, [NIGHT, root], { cwd: root, env: nightEnv(root), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const { pid } = child;
  const startedAt = now();
  const lines = [];
  running.add(child);
  for (const stream of [child.stdout, child.stderr]) {
    createInterface({ input: stream }).on('line', (line) => {
      lines.push(line);
      onLine(line);
    });
  }
  const timer = setTimeout(() => child.kill('SIGKILL'), minutes * MINUTE_MS);
  const ended = new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      running.delete(child);
      writeFileSync(pathsOf(root).output(pid), `${lines.join('\n')}\n`);
      resolve({ pid, startedAt, endedAt: now(), code, signal, byItself: readEnd(root, pid) !== null, lastWords: lastWords(lines) });
    });
  });
  return { pid, lines, ended, isOver: () => !running.has(child), kill: () => child.kill('SIGKILL') };
}

/** The last thing it said that is not a line of the log. */
const lastWords = (lines) => lines.findLast((line) => line.trim() !== '' && !line.startsWith('[')) ?? '';

export function stopAll() {
  for (const child of running) child.kill('SIGKILL');
}

async function waitUntil(isTrue, night, deadline = Infinity) {
  while (!await isTrue()) {
    if (night.isOver() || Date.now() > deadline) return false;
    await sleep(POLL_MS);
  }
  return true;
}

const wordsOf = (line) => line.split(' ').slice(1, 3);

function hasStartedTirion(lines, step) {
  const from = lines.findIndex((line) => wordsOf(line).join(' ') === `${step} step-start`);
  return from !== -1 && lines.slice(from).some((line) => wordsOf(line)[1] === 'start');
}

/**
 * Waits until Tirion's own process is at work. Resolves to `family`, the processes of Tirion by then, and `unseen`,
 * which is true if this computer did not show its processes.
 */
async function meetTirion(root, night, step, realTirion) {
  let family = [];
  let unseen = false;
  const isAtWork = ({ command }) => command.includes(root);
  const look = async () => {
    // Under load the list can fail once, which must not end the whole drill.
    const processes = await listProcesses().catch(() => null);
    unseen = processes === null;
    family = descendantsOf(processes ?? [], night.pid);
    return family.some(isAtWork);
  };
  if (!await waitUntil(() => hasStartedTirion(night.lines, step), night)) return { family, unseen };
  const met = await waitUntil(look, night, Date.now() + TIRION_START_MS);
  if (met && realTirion) {
    await sleep(INTO_THE_REPAIR_MS);
    await look();
  }
  return { family: family.filter(isAtWork), unseen };
}

/**
 * Flies until the middle of `target`, a step as `learnSteps` describes it, and kills the process there with SIGKILL.
 * Resolves to how it ended, with the processes of Tirion that were running at that moment.
 */
export async function killAt(root, target, { realTirion = false, ...options } = {}) {
  const { held } = pathsOf(root);
  writePlan(root, { hold: target });
  const night = launch(root, options);
  const { family, unseen } = target.tirion ? await meetTirion(root, night, target.step, realTirion) : { family: [], unseen: false };
  const reached = target.tirion ? family.length > 0 : await waitUntil(() => existsSync(held), night);
  const killedAt = now();
  night.kill();
  const end = await night.ended;
  // The next process, and a Tirion that outlived this one, must not stand still again.
  writePlan(root);
  rmSync(held, { force: true });
  return { ...end, step: target.step, tirion: target.tirion, reached, killedAt, family, unseen };
}

/** Starts Redeye on a flight and waits for it to end by itself. */
export const fly = (root, options) => launch(root, options).ended;
