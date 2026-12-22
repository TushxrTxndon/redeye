import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { run } from '../src/exec.mjs';

const POLL_MS = 250;
const QUERY = '[Console]::OutputEncoding = [Text.Encoding]::UTF8; '
  + 'Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId, CommandLine | ConvertTo-Json -Compress';

async function listOnWindows() {
  const shell = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const found = JSON.parse(await run(shell, ['-NoProfile', '-NonInteractive', '-Command', QUERY]));
  return found.map(({ ProcessId, ParentProcessId, CommandLine }) => ({ pid: ProcessId, parent: ParentProcessId, command: CommandLine ?? '' }));
}

/** Linux tells it in files, so that a small container without the program `ps` will do. */
export function readProc(folder = '/proc') {
  return readdirSync(folder).filter((name) => /^\d+$/.test(name)).flatMap((name) => {
    try {
      const stat = readFileSync(join(folder, name, 'stat'), 'utf8');
      // The program's name comes first, in brackets, and may hold spaces and brackets of its own.
      const [state, parent] = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
      const command = readFileSync(join(folder, name, 'cmdline'), 'utf8').replaceAll('\0', ' ').trim();
      return state === 'Z' ? [] : [{ pid: Number(name), parent: Number(parent), command }];
    } catch {
      // It ended while we were looking.
      return [];
    }
  });
}

export function parsePs(text) {
  return text.split('\n').filter((line) => line.trim() !== '').map((line) => {
    const [pid, parent, ...command] = line.trim().split(/\s+/);
    return { pid: Number(pid), parent: Number(parent), command: command.join(' ') };
  });
}

/** Every process of this computer that we may see, as { pid, parent, command }. */
export async function listProcesses() {
  if (process.platform === 'win32') return listOnWindows();
  if (process.platform === 'linux') return readProc();
  return parsePs(await run('/bin/ps', ['-A', '-ww', '-o', 'pid=,ppid=,command=']));
}

export function descendantsOf(processes, pid) {
  const found = [];
  const queue = [pid];
  while (queue.length > 0) {
    const parent = queue.shift();
    // Windows reuses process ids, so a child can seem to be its own ancestor.
    const children = processes.filter((entry) => entry.parent === parent && entry.pid !== pid && !found.includes(entry));
    found.push(...children);
    queue.push(...children.map((child) => child.pid));
  }
  return found;
}

/** The processes that work in `folder`, and those of `known` that still are what they were. A pid alone may be somebody else's by now. */
export function belonging(processes, folder, known = []) {
  const isKnown = ({ pid, command }) => known.some((entry) => entry.pid === pid && entry.command === command);
  return processes.filter((entry) => entry.pid !== process.pid && (entry.command.includes(folder) || isKnown(entry)));
}

/** Gives processes that are about to end a moment to do so, then ends the rest. Resolves to those that had to be ended. */
export async function sweep(folder, known = [], { patienceMs = 10_000, list = listProcesses, kill = process.kill } = {}) {
  const deadline = Date.now() + patienceMs;
  let left = belonging(await list(), folder, known);
  while (left.length > 0 && Date.now() < deadline) {
    await sleep(POLL_MS);
    left = belonging(await list(), folder, known);
  }
  for (const { pid } of left) {
    try {
      kill(pid, 'SIGKILL');
    } catch {
      // It ended in the meantime, or it is not ours to end; it is reported either way.
    }
  }
  return left;
}
