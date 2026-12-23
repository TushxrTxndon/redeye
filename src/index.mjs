import { join, resolve } from 'node:path';
import { loadConfig } from './config.mjs';
import { describeFindings, examine, isReady } from './doctor.mjs';
import { run } from './exec.mjs';
import { createGit } from './git.mjs';
import { createGithub } from './github.mjs';
import { createMechanic } from './mechanic.mjs';
import { createFormat, createSandbox } from './sandbox.mjs';
import { createScrub } from './scrub.mjs';
import { createSonar } from './sonar.mjs';
import { createState } from './state.mjs';
import { createThinker } from './thinker.mjs';
import { createSecretsScan } from './tirion-checks.mjs';
import { runShift, writeReport } from './tower.mjs';

const USAGE = `Usage: node src/index.mjs <command>
  watch              repair red PRs until the configured hours are over
  watch --go-on      go on with the open shift, or close it when its hours are over, but start none
  once               poll once, handle what is there and stop
  once --pr <number> handle only that PR
  report             rebuild the report from the saved state
  doctor             check that everything a night needs is in place`;
const NOT_STARTED = 'Nothing was started, and an open shift is left as it is. Fix this, then run the same command again.';
const INTERRUPTED = 130;

/** The command line as { command, pr } and perhaps `goOn`, or null when it makes no sense. */
export function parseArguments([command, ...rest]) {
  if (!['watch', 'once', 'report', 'doctor'].includes(command)) return null;
  if (rest.length === 0) return { command, pr: null };
  const [flag, number] = rest;
  if (command === 'watch' && rest.length === 1 && flag === '--go-on') return { command, pr: null, goOn: true };
  const valid = command === 'once' && rest.length === 2 && flag === '--pr' && /^[1-9]\d{0,9}$/.test(number);
  return valid ? { command, pr: Number(number) } : null;
}

const connectSonar = ({ sonar: { project, token, host } }) => createSonar({ project, token, host });

/** The real outside world of a shift. The tests run in the image `imageId`, so that it cannot change during a night. */
function connector({ config, imageId, env, run: runProgram, onMechanic }) {
  const { target, workDir } = config;
  const sandbox = { target: { ...target, image: imageId ?? target.image }, run: runProgram };
  return ({ shiftDir, log }) => {
    const mechanic = createMechanic({ config, stateDir: shiftDir, log, env });
    onMechanic(mechanic);
    return {
      github: createGithub({ repo: target.repo, base: target.base, run: runProgram }),
      git: createGit({ repo: target.repo, workDir, run: runProgram }),
      sonar: connectSonar(config),
      runTests: createSandbox(sandbox),
      formatFiles: createFormat(sandbox),
      mechanic,
      scanSecrets: createSecretsScan({ config, run: runProgram, env }),
      thinker: createThinker({ config, run: runProgram, dir: resolve(workDir, 'thinker'), env }),
    };
  };
}

/**
 * Ctrl+C reaches the programs we started as well, and what they then report must not be saved as a result.
 * So this stops at once: everything up to the last finished step is on disk already.
 */
function stopOnSignal(stop) {
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, stop);
  return () => ['SIGINT', 'SIGTERM'].forEach((signal) => process.removeListener(signal, stop));
}

async function fly({ command, pr, goOn, config, env, scrub, print, connect, exit, run: runProgram }) {
  let mechanic;
  const ignoreSignals = stopOnSignal(() => {
    // Ends a running Tirion too; its session is resumed later.
    mechanic?.dispose();
    print('Stopped. Run the same command to go on from the last finished step.');
    exit(INTERRUPTED);
  });
  try {
    // Before the saved shift is even opened: an outage now must not cost it anything.
    let imageId = null;
    const onImage = (answer) => { imageId = answer.trim() || null; };
    const findings = await examine({ loadConfig: () => config, connectSonar, run: runProgram, env, onImage });
    if (!isReady(findings)) {
      print(`${describeFindings(findings)}\n${NOT_STARTED}`);
      return 1;
    }
    const { reached, report } = await runShift({
      config, scrub, pr, goOn, imageId, command: pr === null ? command : `${command} --pr ${pr}`, echo: true,
      connect: connect ?? connector({ config, imageId, env, run: runProgram, onMechanic: (created) => { mechanic = created; } }),
    });
    print(reached ? `Report: ${report}` : 'GitHub could not be reached. Run the same command again later.');
    return reached ? 0 : 1;
  } finally {
    ignoreSignals();
  }
}

function report({ config, scrub, print }) {
  const state = createState(resolve(config.stateDir));
  if (!state.shift) throw new Error('there is no shift to report on yet: run "watch" or "once" first');
  print(`Report: ${writeReport({ config, state, scrub, now: Date.now() })}`);
  return 0;
}

async function doctor({ env, file, print, run: runProgram }) {
  const findings = await examine({ loadConfig: () => loadConfig({ env, file }), connectSonar, run: runProgram, env });
  print(describeFindings(findings));
  return isReady(findings) ? 0 : 1;
}

/** Resolves to the exit code. `options` replaces the outside world in tests. */
export async function main(argv, options = {}) {
  const { env = process.env, file = 'redeye.config.json', print = console.log, connect, exit = process.exit, run: runProgram = run } = options;
  const wanted = parseArguments(argv);
  if (!wanted) {
    print(USAGE);
    return 2;
  }
  const scrub = createScrub({ secrets: [env.SONAR_TOKEN, env.GH_TOKEN, env.GITHUB_TOKEN, env.DISCORD_WEBHOOK] });
  const say = (text) => print(scrub(text));
  try {
    if (wanted.command === 'doctor') return await doctor({ env, file, print: say, run: runProgram });
    const config = loadConfig({ env, file });
    if (wanted.command === 'report') return report({ config, scrub, print: say });
    return await fly({ ...wanted, config, env, scrub, print: say, connect, exit, run: runProgram });
  } catch (error) {
    say(`redeye: ${error.message}`);
    return 1;
  }
}

if (import.meta.main ?? process.argv[1] === join(import.meta.dirname, 'index.mjs')) {
  process.exitCode = await main(process.argv.slice(2));
}
