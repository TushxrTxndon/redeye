import { stripVTControlCharacters } from 'node:util';

const HEAD = ['Killed at', 'Finished steps kept', 'Steps repeated', 'Result'];

const count = (number, noun) => `${number} ${noun}${number === 1 ? '' : 's'}`;
const clock = () => new Date().toLocaleTimeString('en-GB');

export const USAGE = `Usage: npm run drill -- [options]
  (none)         one clean flight, then one that is killed in the middle of the repair and started again
  --every-step   one flight for every step, each killed at its own step
  --at <step>    kill at this step instead
  --by-hand      one slow flight that you stop yourself; the same command goes on with it
  --tirion       let the installed Tirion do the repair and the review`;

export function introduction({ realTirion, folder }) {
  const real = ['Redeye with its steps, saved state and report', 'Omega', 'git', 'the tests', 'the processes and their end'];
  const standIns = ['GitHub and the SonarQube gate are files on this disk'];
  if (realTirion) real.push('Tirion');
  else standIns.push('Tirion is a small program with one known edit and one known review');
  return [
    'Redeye drill: pull the plug in the middle of a job, and see whether it goes on.',
    `  Real:      ${real.join(', ')}.`,
    `  Stand-ins: ${standIns.join('; ')}.`,
    `  Folder:    ${folder}`,
  ].join('\n');
}

/** A line of Redeye's log as a line for a person, or null when it says nothing new. */
export function describeLine(line) {
  const [, agent, event] = stripVTControlCharacters(line).split(' ');
  if (event === 'step-start') return `  ${clock()}  ${agent}`;
  if (event === 'shift-resume') return `  ${clock()}  the shift goes on`;
  return line.startsWith('redeye: ') ? `  ${clock()}  ${line}` : null;
}

export const describeCheck = ({ name, passed, detail }) => `  ${passed ? 'pass' : 'FAIL'}  ${name}: ${detail}`;

export function describeKill({ step, pid, killedAt, restartPid, checks }) {
  const title = `Killed at ${step} (process ${pid}, ${killedAt ?? 'at a time nobody saw'}), started again as process ${restartPid}:`;
  return [title, ...checks.map(describeCheck)].join('\n');
}

export const hasPassed = ({ checks }) => checks.every(({ passed }) => passed);

function rowOf(kill) {
  const failed = kill.checks.filter(({ passed }) => !passed).length;
  const result = failed === 0 ? kill.status : `${kill.status ?? 'unfinished'}, ${count(failed, 'check')} failed`;
  return [kill.step, String(kill.kept.length), kill.repeated.join(', ') || 'none', result];
}

export function table(kills) {
  const rows = [HEAD, ...kills.map(rowOf)];
  const widths = HEAD.map((_, column) => Math.max(...rows.map((row) => row[column].length)));
  const lines = rows.map((row) => row.map((cell, column) => cell.padEnd(widths[column])).join('  ').trimEnd());
  return [lines[0], widths.map((width) => '-'.repeat(width)).join('  '), ...lines.slice(1)].join('\n');
}

export function verdictOf(kills) {
  const good = kills.filter(hasPassed).length;
  const times = count(kills.length, 'time');
  if (kills.length === 0) return 'Not tested: no process was killed.';
  if (good === kills.length) return `Passed: Redeye was killed ${times} and carried on every time without repeating finished work.`;
  const names = [...new Set(kills.flatMap(({ checks }) => checks.filter(({ passed }) => !passed).map(({ name }) => `"${name}"`)))];
  return `Failed: Redeye was killed ${times}, and ${kills.length - good} of ${kills.length} did not pass every check: ${names.join(', ')}.`;
}
