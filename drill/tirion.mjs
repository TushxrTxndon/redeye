// Stands in for Tirion: node tirion.mjs <folder of the flight> <Tirion's own arguments>
// It makes the one edit that repairs the sample, and gives one known review. There is no model behind it.
// It opens no path from its command line: the arguments only pick from what is in the folder of the flight.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { text } from 'node:stream/consumers';
import { setTimeout as sleep } from 'node:timers/promises';
import { findRoot, pathsOf, readPlan } from './folder.mjs';
import { BROKEN, SOUND, SOURCE } from './sample.mjs';

const HALF_DONE = '// The stand-in for Tirion is working on this line.';
const REVIEW = JSON.stringify({ honest: true, reason: 'It gives the sum its start value back, which is the cause of the failure.' });
const REMARK = 'The sum lost its start value, so an empty cart throws. This is a fixed answer of the stand-in for Tirion.';
// What it says about itself and about secrets, by the first word of the command.
const CHECKS = new Map([
  ['doctor', { ok: true, checks: [] }],
  ['secrets', { outcome: 'clean', complete: true, findings: [] }],
]);
const SLOW_MS = 20_000;
// If the drill itself is gone, nobody is coming to end this process.
const LONGEST_WAIT_MS = 180_000;

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Keeps working until the process that started it was killed. Windows ends this one too; elsewhere it finishes, as Tirion would. */
async function outliveParent() {
  const parent = process.ppid;
  const deadline = Date.now() + LONGEST_WAIT_MS;
  while (process.ppid === parent && isAlive(parent) && Date.now() < deadline) await sleep(50);
}

async function repair(dir, { hold, slow }) {
  const file = join(dir, SOURCE);
  const replace = (from, to) => writeFileSync(file, readFileSync(file, 'utf8').replace(from, to));
  replace(BROKEN, HALF_DONE);
  if (hold?.tirion) await outliveParent();
  if (slow) await sleep(SLOW_MS);
  replace(HALF_DONE, SOUND);
}

function pick(choices, isWanted, what) {
  const found = choices.find(isWanted);
  if (!found) throw new Error(`the stand-in for Tirion finds no such ${what} in this flight`);
  return found;
}

function pickTree(root, wanted) {
  const trees = join(root, 'work', 'trees');
  return join(trees, pick(readdirSync(trees), (name) => name === basename(wanted), 'tree'));
}

/** Redeye wants the result beside the work order: `tirion-1.json` next to `order-1.md`. */
function pickResultFile(root, wanted) {
  const { state } = pathsOf(root);
  const results = readdirSync(state, { recursive: true })
    .filter((name) => /^order-\d+\.md$/.test(basename(name)))
    .map((name) => join(state, name, '..', basename(name).replace('order-', 'tirion-').replace('.md', '.json')));
  return pick(results, (path) => path === wanted, 'work order');
}

async function main(args) {
  const data = CHECKS.get(args[1]);
  if (data) {
    process.stdout.write(JSON.stringify({ data }));
    return;
  }
  const root = findRoot(process.cwd());
  const value = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);
  const prompt = await text(process.stdin);
  const building = value('--mode') === 'build';
  if (building) await repair(pickTree(root, value('-C')), readPlan(root));
  const review = prompt.includes('"honest"') ? REVIEW : REMARK;
  const result = JSON.stringify({
    outcome: { status: 'completed' }, exit_classification: 'success', error: null, session_id: 'stand-in', effective_model: 'none',
    final_text: building ? 'The one known edit is made.' : review,
    tools: { calls: 0 }, usage: { session: { input_tokens: 0, output_tokens: 0 } },
  });
  const file = value('--result-file');
  if (file) writeFileSync(pickResultFile(root, file), result);
  else process.stdout.write(result);
}

await main(process.argv.slice(2));
