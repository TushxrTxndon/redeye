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
