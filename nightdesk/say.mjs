import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isRunId } from './nights.mjs';
import { speak as speakAloud } from './voice.mjs';

const USAGE = 'Usage: npm run say -- <runId>\nReads runs/<runId>-handover.txt aloud into runs/<runId>-handover.wav, and never over an older recording.';

/** Why this handover cannot be read into that file, or ''. */
function problemOf(transcript, recording) {
  if (existsSync(recording)) return `${recording} is there already and is not overwritten`;
  if (!existsSync(transcript)) return `there is no ${transcript}`;
  return readFileSync(transcript, 'utf8').trim() === '' ? `${transcript} is empty` : '';
}

/** Resolves to the exit code. */
export async function main(args, { runsDir = 'runs', print = console.log, speak = speakAloud } = {}) {
  const [runId] = args;
  if (args.length !== 1 || !isRunId(runId)) {
    print(USAGE);
    return 2;
  }
  const [transcript, recording] = ['.txt', '.wav'].map((ending) => join(runsDir, `${runId}-handover${ending}`));
  const problem = problemOf(transcript, recording);
  if (problem) {
    print(`say: ${problem}`);
    return 1;
  }
  if (!await speak({ text: readFileSync(transcript, 'utf8'), out: recording })) {
    print('say: the voice of this computer did not work, so nothing was written');
    return 1;
  }
  print(`${recording} is written. Listen to it once before you publish it.`);
  return 0;
}

if (import.meta.main ?? process.argv[1] === join(import.meta.dirname, 'say.mjs')) {
  process.exitCode = await main(process.argv.slice(2));
}
