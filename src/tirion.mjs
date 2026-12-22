import { accessSync, constants, lstatSync, statSync } from 'node:fs';
import { basename, delimiter, isAbsolute, resolve } from 'node:path';

const WINDOWS = process.platform === 'win32';

const PASSED = [
  'PATH', 'PATHEXT', 'SystemRoot', 'SystemDrive', 'COMSPEC', 'TEMP', 'TMP', 'HOME', 'HOMEDRIVE', 'HOMEPATH',
  'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'TIRION_HOME', 'LANG',
];

const CONNECTION_LOST = 75;

// How Tirion and the providers word a model that is out of reach for now.
const TROUBLE = [
  /(?<![a-z])(?:usage|rate|plan)(?:[^a-z].{0,20})?limit/i,
  /quota|overload|at capacity/i,
  /\b(?:429|503|529)\b/,
  /provider stream|reply stopped early/i,
  /(?<![a-z])sign(?:ed)?[ -]in|logged in|login|credential|unauthorized|authentication|api key/i,
];

/** Not the PR's fault: the checkpoint stays and Tower tries the same step again later. */
export class ProviderUnavailable extends Error {
  name = 'ProviderUnavailable';
  // Omega's runtime can repeat a failed model call at once; Tirion has already done its own retries.
  retryable = false;
}

function lookUp(env, name) {
  const key = Object.keys(env).find((candidate) => candidate.toUpperCase() === name.toUpperCase());
  return env[name] ?? env[key];
}

function isProgram(file) {
  try {
    accessSync(file, constants.X_OK);
    // Windows refuses to follow the links that Store apps put on PATH, though it starts them.
    return !(WINDOWS ? lstatSync(file) : statSync(file)).isDirectory();
  } catch {
    return false;
  }
}

function endings(command, env) {
  if (!WINDOWS) return [''];
  const known = (lookUp(env, 'PATHEXT') || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean);
  const complete = known.some((ending) => command.toUpperCase().endsWith(ending.toUpperCase()));
  return complete ? ['', ...known] : known;
}

// Node cannot start a script such as npm.cmd by itself.
const startable = (file) => !WINDOWS || /\.(?:com|exe)$/i.test(file);

/**
 * The absolute path of a program on PATH. Windows, and a PATH with an empty or relative entry, would
 * look in the working directory too, where a PR can plant a program of the same name.
 */
export function resolveCommand(command, env) {
  if (isAbsolute(command)) return command;
  const entries = (lookUp(env, 'PATH') ?? '').split(delimiter).map((entry) => entry.replace(/^"([^"]*)"$/, '$1'));
  const folders = basename(command) === command ? entries.filter((entry) => isAbsolute(entry)) : [];
  const names = endings(command, env).map((ending) => command + ending);
  const files = folders.flatMap((folder) => names.map((name) => resolve(folder, name))).filter(isProgram);
  const found = files.find(startable) ?? files[0];
  if (!found) throw new Error(`cannot find the program "${command}": give its absolute path or add its folder to PATH`);
  return found;
}

/** All that Tirion sees of our environment. */
export function tirionEnv({ tirion: { provider, model } }, env) {
  const passed = PASSED.map((name) => [name, lookUp(env, name)]);
  const chosen = [['TIRION_BUILD_PROVIDER_PROFILE', provider], ['TIRION_BUILD_BASE_MODEL', model]];
  return Object.fromEntries([...passed, ...chosen].filter(([, value]) => typeof value === 'string'));
}

export const effortArgs = ({ tirion: { effort } }) => (effort ? ['--reasoning-effort', effort] : []);

function parse(text) {
  try {
    return JSON.parse(text) ?? {};
  } catch {
    return {};
  }
}

function stateOf({ outcome, exit_classification: kind, error }, code) {
  if (outcome?.status === 'completed') return 'completed';
  if (code === CONNECTION_LOST || kind === 'connection_lost') return 'unavailable';
  // A refused permission names the file or address it was about, which can be rate-limit.js.
  const trouble = kind !== 'permission_fail' && TROUBLE.some((pattern) => pattern.test(error ?? ''));
  return trouble ? 'unavailable' : 'failed';
}

/** Reads what `tirion --format result-json` wrote. `error` is null only for a completed run. */
export function readResult({ text, code }) {
  const result = parse(text);
  const state = stateOf(result, code);
  const reason = result.error || result.exit_classification || 'Tirion left no readable result';
  const usage = result.usage?.session;
  return {
    state,
    session: result.session_id ?? null,
    text: result.final_text ?? '',
    error: state === 'completed' ? null : reason,
    model: result.effective_model ?? null,
    toolCalls: result.tools?.calls ?? 0,
    tokens: { input: usage?.input_tokens ?? 0, output: usage?.output_tokens ?? 0 },
  };
}
