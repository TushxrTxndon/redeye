import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { lstat, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { resolveCommand } from './tirion.mjs';

const TEST_TIMEOUT_MS = 600_000;
const DOCKER_FAILED = 125;
const HOST_ENV = ['PATH', 'SystemRoot', 'TEMP', 'TMP', 'HOME'];

/** Docker is down or has no image. Not the PR's fault: the checkpoint stays and Tower tries the same step again later. */
export class SandboxUnavailable extends Error {
  name = 'SandboxUnavailable';
}

function hostEnv() {
  const kept = HOST_ENV.filter((key) => process.env[key] !== undefined).map((key) => [key, process.env[key]]);
  return { ...Object.fromEntries(kept), CI: '1' };
}

function dockerArgs(name, dir, idFile, image, command) {
  return [
    'run', '--rm', '--init', '--network', 'none', '--memory', '2g', '--cpus', '2', '--pids-limit', '512',
    '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--name', name, '--cidfile', idFile,
    '-v', `${dir}:/deps/work`, '-w', '/deps/work', image, ...command,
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

/** Runs a command in a checkout, in a container of its own unless the target says otherwise. */
function createRunner({ target, run }) {
  /** Whether docker answers and has the image. */
  const isReady = () => run('docker', ['image', 'inspect', '--format', '{{.Id}}', target.image]).then(() => true, () => false);

  /**
   * Whether docker itself failed. A suite can exit with 125 too, and print whatever docker prints. But docker writes
   * the id file only once there is a container, and outside of the checkout, where a suite cannot reach it.
   */
  async function isOutage({ code }, idFile) {
    if (code === 'ENOENT') return true;
    if (code === DOCKER_FAILED && !existsSync(idFile)) return true;
    return (code === DOCKER_FAILED || code === 'ETIMEDOUT') && !await isReady();
  }

  async function runInDocker(dir, command) {
    const name = `redeye-${randomBytes(6).toString('hex')}`;
    const idFile = join(tmpdir(), `${name}.cid`);
    try {
      await run('docker', dockerArgs(name, dir, idFile, target.image, command), { timeoutMs: TEST_TIMEOUT_MS });
    } catch (error) {
      // Killing the docker client leaves the container running.
      if (typeof error.code !== 'number') await run('docker', ['rm', '-f', name]).catch(() => {});
      if (await isOutage(error, idFile)) throw new SandboxUnavailable(`docker cannot start a container: ${error.message}`, { cause: error });
      throw error;
    } finally {
      await rm(idFile, REMOVE).catch(() => {});
    }
  }

  function runOnHost(dir, [command, ...args]) {
    // A path such as ./gradlew names the checkout's own program on purpose; a bare name never does.
    const program = basename(command) === command ? resolveCommand(command, process.env) : command;
    return run(program, args, { cwd: dir, env: hostEnv(), timeoutMs: TEST_TIMEOUT_MS });
  }

  // Resolves to the exit note for a command that ran; a numeric exit code is how failing tests look.
  return async function execute(dir, command) {
    try {
      await (target.sandbox === 'docker' ? runInDocker(dir, command) : runOnHost(dir, command));
      return '';
    } catch (error) {
      if (typeof error.code !== 'number') throw error;
      return ` (exit ${error.code}: ${String(error.stderr ?? '').slice(-500).trim()})`;
    }
  };
}

export function createSandbox({ target, run, parseJunit }) {
  const execute = createRunner({ target, run });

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
      const note = await execute(root, target.test);
      const xml = await readReport(junit);
      return xml === null ? cannotRun(`no junit file at ${target.junit}${note}`) : believe(parse(xml), note);
    } catch (error) {
      if (error instanceof SandboxUnavailable) throw error;
      return cannotRun(error.message);
    } finally {
      // The report must not end up in the fix commit. If it cannot go, the next run refuses to start on it.
      await rm(junit, REMOVE).catch(() => {});
    }
  };
}

/** The function that lays out files with `target.format`, run like the tests. It resolves to { error }, null when it worked. */
export function createFormat({ target, run }) {
  const execute = createRunner({ target, run });
  return async function formatFiles(dir, paths) {
    try {
      // The leading ./ keeps a file called --config=x.py from being read as an option.
      const note = await execute(resolve(dir), [...target.format, ...paths.map((path) => `./${path}`)]);
      return { error: note.trim() || null };
    } catch (error) {
      if (error instanceof SandboxUnavailable) throw error;
      return { error: error.message };
    }
  };
}
