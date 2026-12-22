import { spawn } from 'node:child_process';
import { join } from 'node:path';

const TAIL = 4000;
// A test stuck in a print loop must not eat the memory of the whole night.
const MAX_OUTPUT = 64 * 1024 * 1024;
const FALLBACK_MS = 2000;
const GIVE_UP_MS = 4000;

/** Windows' own programs by their full path: a bare name is looked up in folders that others may be able to write to. */
export const inSystem32 = (...path) => join(process.env.SystemRoot ?? String.raw`C:\Windows`, 'System32', ...path);

function killTree(child) {
  if (process.platform !== 'win32') {
    process.kill(-child.pid, 'SIGKILL');
  } else if (child.exitCode === null) {
    // Only while it runs: Windows soon gives the pid of a finished process to another one.
    spawn(inSystem32('taskkill.exe'), ['/T', '/F', '/PID', String(child.pid)], { windowsHide: true, stdio: 'ignore' })
      .on('error', () => {})
      .unref();
  }
}

function failure(message, code, out, err) {
  return Object.assign(new Error(message), { code, stdout: out.join('').slice(-TAIL), stderr: err.join('').slice(-TAIL) });
}

/** `onOutput` gets stdout and stderr as text while it arrives. `kill` replaces the tree killer in tests. */
export function run(command, args, options = {}) {
  const { cwd, input, env, timeoutMs = 120_000, okCodes = [0], onOutput, kill = killTree } = options;
  return new Promise((resolve, reject) => {
    const out = [];
    const err = [];
    const timers = [];
    let size = 0;
    let stopping = false;

    const fail = (message, code) => {
      timers.forEach((timer) => clearTimeout(timer));
      reject(failure(message, code, out, err));
    };

    // A process group of its own lets a timeout reach grandchildren outside Windows.
    const child = spawn(command, args, { cwd, env, windowsHide: true, detached: process.platform !== 'win32' });
    child.on('error', (error) => {
      // A refused kill is reported here too; stop() has a deadline for that.
      if (!stopping) fail(`${command}: ${error.message}`, error.code);
    });
    if (child.pid === undefined) return;

    // The process may survive every kill, so neither this promise nor Node's own exit waits for it.
    const stop = (message, code) => {
      if (stopping) return;
      stopping = true;
      const giveUp = () => fail(message, code);
      child.once('close', giveUp);
      child.stdio.forEach((stream) => stream.destroy());
      child.unref();
      timers.push(setTimeout(() => child.kill('SIGKILL'), FALLBACK_MS), setTimeout(giveUp, GIVE_UP_MS));
      try {
        kill(child);
      } catch {
        child.kill('SIGKILL');
      }
    };

    const collect = (chunks) => (chunk) => {
      chunks.push(chunk);
      size += chunk.length;
      if (size > MAX_OUTPUT) stop(`${command} printed more than ${MAX_OUTPUT} characters`, 'ENOBUFS');
      try {
        onOutput?.(chunk);
      } catch (error) {
        stop(`${command}: onOutput failed: ${error.message}`, error.code);
      }
    };
    child.stdout.setEncoding('utf8').on('data', collect(out));
    child.stderr.setEncoding('utf8').on('data', collect(err));
    // The child may exit without reading its input; its exit code tells the story.
    child.stdin.on('error', () => {});
    child.stdin.end(input);
    timers.push(setTimeout(() => stop(`${command} timed out after ${timeoutMs} ms`, 'ETIMEDOUT'), timeoutMs));

    child.on('close', (exitCode, signal) => {
      if (stopping) return;
      const code = exitCode ?? signal;
      if (!okCodes.includes(code)) {
        fail(`${command} exited with ${code}: ${err.join('').slice(-500).trim()}`, code);
        return;
      }
      timers.forEach((timer) => clearTimeout(timer));
      resolve(out.join(''));
    });
  });
}
