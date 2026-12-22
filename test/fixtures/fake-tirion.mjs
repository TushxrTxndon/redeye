// Stands in for Tirion: node fake-tirion.mjs <mode> <record file> <Tirion's own arguments>
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { text } from 'node:stream/consumers';
import { setTimeout as sleep } from 'node:timers/promises';

const RESULTS = {
  work: { outcome: { status: 'completed' }, exit_classification: 'success', final_text: 'All fixed.', error: null },
  fail: { outcome: { status: 'failed' }, exit_classification: 'failure', final_text: '', error: 'agent error: gave up' },
  limit: {
    outcome: { status: 'failed' },
    exit_classification: 'failure',
    final_text: 'half an answer '.repeat(500),
    error: "Your Claude plan's limit is reached · try again once it resets",
  },
};

function finish(mode, value) {
  if (value('--mode') === 'build') writeFileSync(join(value('-C'), 'fixed.txt'), 'fixed');
  const result = JSON.stringify({
    session_id: 'sess_fake',
    tools: { calls: 3 },
    usage: { session: { input_tokens: 1200, output_tokens: 340, estimated_usd_micros: 120_000 } },
    effective_model: 'fake-model',
    ...RESULTS[mode],
  });
  const file = value('--result-file');
  if (file) writeFileSync(file, result);
  // Next to a result file, the copy on stdout is cut, as captured output can be.
  process.stdout.write(file ? result.slice(0, 50) : result);
  process.exitCode = mode === 'work' ? 0 : 1;
}

async function main([mode, record, ...args]) {
  const value = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);
  const stdin = await text(process.stdin);
  const prompt = value('--prompt');
  const order = prompt.startsWith('@') ? readFileSync(prompt.slice(1), 'utf8') : stdin;
  const { env, pid } = process;
  appendFileSync(record, `${JSON.stringify({ args, env, pid, cwd: process.cwd(), stdin, order })}\n`);

  // Longer than a slow computer needs for the next night, which has to end this one.
  if (mode === 'hang') await sleep(90_000);
  else if (mode === 'crash') process.exitCode = 2;
  else finish(mode, value);
}

// `node --test` runs every file under test/, this one too, without arguments.
if (process.argv.length > 2) await main(process.argv.slice(2));
