import { randomBytes } from 'node:crypto';
import { lstat, readFile, rm } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { resolveCommand } from './tirion.mjs';

const TEST_TIMEOUT_MS = 600_000;
const HOST_ENV = ['PATH', 'SystemRoot', 'TEMP', 'TMP', 'HOME'];

function hostEnv() {
  const kept = HOST_ENV.filter((key) => process.env[key] !== undefined).map((key) => [key, process.env[key]]);
  return { ...Object.fromEntries(kept), CI: '1' };
}

function dockerArgs(name, dir, { image, test }) {
  return [
    'run', '--rm', '--init', '--network', 'none', '--memory', '2g', '--cpus', '2', '--pids-limit', '512',
    '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--name', name,
    '-v', `${dir}:/deps/work`, '-w', '/deps/work', image, ...test,
  ];
}

// Scanners and leftover processes hold files open on Windows for a moment.
const REMOVE = { recursive: true, force: true, maxRetries: 5 };

const cannotRun = (error) => ({ ran: 0, failed: [], messages: {}, error });

// A red exit with no failed test means the report leaves something out, so it must not pass for green.
function believe(report, note) {
  if (!note || report.error || report.failed.length > 0) return report;
  return { ...report, error: `the suite failed but its report names no failed test${note}` };
}

export function createSandbox({ target, run, parseJunit }) {
  async function runInDocker(dir) {
    const name = `redeye-${randomBytes(6).toString('hex')}`;
    try {
      await run('docker', dockerArgs(name, dir, target), { timeoutMs: TEST_TIMEOUT_MS });
    } catch (error) {
      // Killing the docker client leaves the container running.
      if (typeof error.code !== 'number') await run('docker', ['rm', '-f', name]).catch(() => {});
      throw error;
    }
  }

  function runOnHost(dir) {
    const [command, ...args] = target.test;
    // A path such as ./gradlew names the checkout's own program on purpose; a bare name never does.
    const program = basename(command) === command ? resolveCommand(command, process.env) : command;
    return run(program, args, { cwd: dir, env: hostEnv(), timeoutMs: TEST_TIMEOUT_MS });
  }

  // Resolves to the exit note for a suite that ran; a numeric exit code is how failing tests look.
  async function execute(dir) {
    try {
      await (target.sandbox === 'docker' ? runInDocker(dir) : runOnHost(dir));
      return '';
    } catch (error) {
      if (typeof error.code !== 'number') throw error;
      return ` (exit ${error.code}: ${String(error.stderr ?? '').slice(-500).trim()})`;
    }
  }

  // lstat: a link planted by PR code must not make us read a file outside the checkout.
  async function readReport(path) {
    const stats = await lstat(path).catch(() => null);
    return stats?.isFile() ? readFile(path, 'utf8') : null;
  }

  return async function runTests(dir) {
    const root = resolve(dir);
    const junit = resolve(root, target.junit);
    const parse = parseJunit ?? (await import('./junit.mjs')).parseJunit;
    try {
      await rm(junit, REMOVE);
      const note = await execute(root);
      const xml = await readReport(junit);
      return xml === null ? cannotRun(`no junit file at ${target.junit}${note}`) : believe(parse(xml), note);
    } catch (error) {
      return cannotRun(error.message);
    } finally {
      // The report must not end up in the fix commit. If it cannot go, the next run refuses to start on it.
      await rm(junit, REMOVE).catch(() => {});
    }
  };
}
