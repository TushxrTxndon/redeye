import { existsSync } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
  createShellSubagentProfile,
  FileSubagentSessionStore,
  LocalSandbox,
  SubagentSupervisor,
} from '@future-agi/omega-core';
import { writeAtomic } from './files.mjs';
import { effortArgs, readResult, resolveCommand, tirionEnv } from './tirion.mjs';

const RESUME = 'The previous run was interrupted. Check what is already changed, then finish the work order.';
const GRACE_SECONDS = 60;

export function createMechanic({ config, stateDir, log, env }) {
  const root = resolve(stateDir);
  const { command: [command, ...prefix], timeoutSeconds } = config.tirion;
  const supervisor = new SubagentSupervisor({
    store: new FileSubagentSessionStore(join(root, 'tirion-sessions.json')),
    // Omega sweeps only sessions with its own supervisor id, so the id has to survive a restart.
    supervisorId: 'redeye-mechanic',
  });
  // Never rejects: if the store cannot be read, the first repair fails with the reason.
  const swept = Promise.allSettled([supervisor.sweepStaleSessions()]);

  const tirionArgs = ({ dir, session, orderFile, resultFile }) => [
    '-C', dir, '--mode', 'build', '--access', 'workspace', '--prompt-permission-mode', 'fail-on-ask',
    '--deny-tool', 'shell', '--no-subagents', '--no-memory-auto-save',
    '--session-id', session, '--resume-existing',
    '--format', 'result-json', '--result-file', resultFile, '--timeout', String(timeoutSeconds),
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
      const { id } = await supervisor.start({ task, profile, sandbox, stdin: '' });
      const { result } = await supervisor.wait(id);
      return result?.exitCode;
    } finally {
      await sandbox.dispose();
    }
  }

  async function repair({ flight, attempt, dir, order }) {
    await swept;
    // Before the order is written: a repair that never started must not look like an interrupted one.
    const program = resolveCommand(command, env);
    const folder = join(root, 'flights', flight.id);
    const orderFile = join(folder, `order-${attempt}.md`);
    const resultFile = join(folder, `tirion-${attempt}.json`);
    const alias = `redeye-${flight.id}-${attempt}`;
    const resumed = existsSync(orderFile);
    writeAtomic(orderFile, resumed ? `${RESUME}\n\n${order}` : order);
    // The interrupted run may have left a result, which must not pass for this one's.
    await rm(resultFile, { force: true });

    const startedAt = Date.now();
    log('mechanic', 'start', { flight: flight.id, attempt, session: alias, resumed });
    const args = tirionArgs({ dir: resolve(dir), session: alias, orderFile, resultFile });
    const code = await supervise({ task: alias, dir, program, args });
    const written = await readFile(resultFile, 'utf8').catch(() => '');
    const { state, session: own, model, tokens, text, error } = readResult({ text: written, code });
    // Tirion finds the alias only from the worktree, which is removed; its own id works from anywhere.
    const session = own ?? alias;
    const seconds = Math.round((Date.now() - startedAt) / 1000);
    log('mechanic', 'finish', { flight: flight.id, attempt, session, state, seconds, tokens, error });
    return { state, session, seconds, model, tokens, text };
  }

  async function dispose() {
    supervisor.dispose();
    await swept;
  }

  return { repair, dispose };
}
