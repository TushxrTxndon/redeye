import { existsSync } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import {
  createShellSubagentProfile,
  FileSubagentSessionStore,
  LocalSandbox,
  SubagentSupervisor,
} from '@future-agi/omega-core';
import { estimateIn } from './budget.mjs';
import { inSystem32, run as runProgram } from './exec.mjs';
import { writeAtomic } from './files.mjs';
import { Unreachable } from './flight.mjs';
import { effortArgs, readResult, resolveCommand, tirionEnv } from './tirion.mjs';

const RESUME = 'The previous run was interrupted. Check what is already changed, then finish the work order.';
const GRACE_SECONDS = 60;
// A repair that needs more than this goes round in circles.
const MAX_MODEL_REQUESTS = 60;
const ALIAS = 'redeye-';
const REAP_ATTEMPTS = 10;
const REAP_PAUSE_MS = 200;

// Without "Stop", a refused query would exit with 0 and look like an empty list.
const WINDOWS_LIST = [
  "$ErrorActionPreference = 'Stop'",
  '[Console]::OutputEncoding = [Text.Encoding]::UTF8',
  "Get-CimInstance Win32_Process | ForEach-Object { '{0} {1}' -f $_.ProcessId, $_.CommandLine }",
].join('; ');

/**
 * Ends every Tirion that still repairs a tree in `trees`. One can outlive its Redeye: always outside Windows, and
 * there when a launcher started it. It is known by its command line, as a pid may belong to another program by now.
 * One that only thinks is left alone: it has no tools, and nobody reads its answer.
 */
export function createReaper({ trees, run = runProgram, platform = process.platform, kill = process.kill, wait = delay }) {
  const windows = platform === 'win32';
  const marks = ['--session-id', ALIAS, resolve(trees) + sep];

  /** Pids on Windows, process groups elsewhere. */
  async function find() {
    const text = await (windows
      ? run(inSystem32('WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_LIST])
      : run('/bin/ps', ['-A', '-ww', '-o', 'pgid=', '-o', 'args=']));
    const lines = text.split('\n').filter((line) => marks.every((mark) => line.includes(mark)));
    // A signal to group 0 or 1 would reach ourselves or everybody.
    return [...new Set(lines.map((line) => Number.parseInt(line, 10)))].filter((id) => id > 1);
  }

  /** Whether it worked shows in the next list. */
  async function end(id) {
    try {
      if (windows) await run(inSystem32('taskkill.exe'), ['/T', '/F', '/PID', String(id)]);
      else kill(-id, 'SIGKILL');
    } catch {
      // It may have ended by itself.
    }
  }

  /** Resolves to how many there were, once all are gone. */
  return async function reap() {
    const seen = new Set();
    for (let attempt = 0; attempt < REAP_ATTEMPTS; attempt += 1) {
      const found = await find();
      if (found.length === 0) return seen.size;
      found.forEach((id) => seen.add(id));
      await Promise.all(found.map(end));
      await wait(REAP_PAUSE_MS);
    }
    throw new Error('a Tirion of an earlier run does not end');
  };
}

/** Tirion exits with 1 when it is stopped at the limit of requests, so a run counts as completed only when it exits with 0. */
function readRun(run) {
  const result = readResult(run);
  if (result.state !== 'completed' || run.code === 0) return result;
  return { ...result, state: 'failed', error: `Tirion says completed, but exited with ${run.code}` };
}

export function createMechanic({ config, stateDir, log, env, reap = createReaper({ trees: join(config.workDir, 'trees') }) }) {
  const root = resolve(stateDir);
  const { command: [command, ...prefix], timeoutSeconds } = config.tirion;
  const sessions = join(root, 'tirion-sessions.json');
  const supervisor = new SubagentSupervisor({
    store: new FileSubagentSessionStore(sessions),
    // Omega sweeps only sessions with its own supervisor id, so the id has to survive a restart.
    supervisorId: 'redeye-mechanic',
  });
  const stopping = new AbortController();

  /** Flights go one at a time, so a Tirion found between two repairs belongs to nobody. */
  async function endLeftovers() {
    try {
      const ended = await reap();
      if (ended > 0) log('mechanic', 'leftovers-ended', { ended });
    } catch (error) {
      throw new Unreachable(`cannot make sure that no other Tirion is at work: ${error.message}`, { cause: error });
    }
  }

  async function sweep() {
    // Only one Redeye uses this folder. Omega would wait in vain for a lock whose owner was killed before it signed it.
    await rm(`${sessions}.lock`, { recursive: true, force: true });
    await supervisor.sweepStaleSessions();
  }

  // Never rejects: what is still wrong when a repair starts makes that repair fail with the reason.
  const ready = Promise.allSettled([endLeftovers(), sweep()]);

  const tirionArgs = ({ dir, session, orderFile, resultFile }) => [
    '-C', dir, '--mode', 'build', '--access', 'workspace', '--prompt-permission-mode', 'fail-on-ask',
    '--deny-tool', 'shell', '--no-subagents', '--no-memory-auto-save',
    '--session-id', session, '--resume-existing',
    '--format', 'result-json', '--result-file', resultFile, '--timeout', String(timeoutSeconds),
    '--max-model-requests', String(MAX_MODEL_REQUESTS),
    ...effortArgs(config), '--prompt', `@${orderFile}`,
  ];

  /** Resolves to the exit code. */
  async function supervise({ task, dir, program, args }) {
    const sandbox = new LocalSandbox({ mode: 'local', root: dir, inheritEnv: false });
    const profile = createShellSubagentProfile({
      id: 'tirion',
      name: 'Tirion',
      runtime: 'code-agent',
      command: program,
      args: [...prefix, ...args],
      env: tirionEnv(config, env),
      timeoutMs: (timeoutSeconds + GRACE_SECONDS) * 1000,
    });
    try {
      // Left out, stdin would be the task, and Tirion would put it in front of the work order.
      const { id } = await supervisor.start({ task, profile, sandbox, stdin: '', signal: stopping.signal });
      const { result } = await supervisor.wait(id);
      return result?.exitCode;
    } finally {
      await sandbox.dispose();
    }
  }

  async function repair({ flight, attempt, dir, order }) {
    await ready;
    // Before the order is written: a repair that never started must not look like an interrupted one.
    const program = resolveCommand(command, env);
    // Again, as a launcher that timed out can leave the real Tirion behind.
    await endLeftovers();
    const folder = join(root, 'flights', flight.id);
    const orderFile = join(folder, `order-${attempt}.md`);
    const resultFile = join(folder, `tirion-${attempt}.json`);
    const alias = `${ALIAS}${flight.id}-${attempt}`;
    const resumed = existsSync(orderFile);
    writeAtomic(orderFile, resumed ? `${RESUME}\n\n${order}` : order);
    // The interrupted run may have left a result, which must not pass for this one's.
    await rm(resultFile, { force: true });

    const startedAt = Date.now();
    log('mechanic', 'start', { flight: flight.id, attempt, session: alias, resumed });
    const args = tirionArgs({ dir: resolve(dir), session: alias, orderFile, resultFile });
    const code = await supervise({ task: alias, dir, program, args });
    const written = await readFile(resultFile, 'utf8').catch(() => '');
    const { state, session: own, model, tokens, text, error } = readRun({ text: written, code });
    // Tirion finds the alias only from the worktree, which is removed; its own id works from anywhere.
    const session = own ?? alias;
    const seconds = Math.round((Date.now() - startedAt) / 1000);
    log('mechanic', 'finish', { flight: flight.id, attempt, session, state, seconds, tokens, error });
    return { state, session, seconds, model, tokens, usdMicros: estimateIn(written), text };
  }

  /** The running Tirion is told to end before this returns: after Ctrl+C nobody waits for the promise. */
  async function dispose() {
    stopping.abort();
    await ready;
    supervisor.dispose();
  }

  return { ready, repair, dispose };
}
