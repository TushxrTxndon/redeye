import { resolveCommand, tirionEnv } from './tirion.mjs';

const TIMEOUT_MS = 120_000;

/** Resolves to the `data` that one of Tirion's own commands answers. None of those used here calls a model. */
async function ask({ config, run, env }, args, cwd) {
  const [command, ...prefix] = config.tirion.command;
  // Exit 1 comes with a whole answer too, which `run` would cut if it counted as a failure.
  const options = { cwd, env: tirionEnv(config, env), timeoutMs: TIMEOUT_MS, okCodes: [0, 1] };
  const text = await run(resolveCommand(command, env), [...prefix, ...args], options);
  try {
    return JSON.parse(text).data;
  } catch {
    // The error of the parser would quote the answer.
    throw new Error('Tirion gave no readable answer');
  }
}

const isFinding = (item) => typeof item?.rspec_key === 'string' && typeof item.name === 'string' && Number.isInteger(item.line);

function readScan(data) {
  if (data?.complete === true && data.outcome === 'clean') return [];
  const found = data?.complete !== false && data?.outcome === 'findings' && Array.isArray(data.findings) ? data.findings : [];
  if (found.length === 0 || !found.every(isFinding)) return null;
  return found.map(({ rspec_key: rule, name, line }) => ({ rule, name, line }));
}

/** Looks for secrets in one file of the checkout `dir`. Resolves to what it found, without the values, or to null without an answer. */
export function createSecretsScan(outside) {
  return async function scanSecrets({ dir, path }) {
    try {
      // The path is a stranger's. With ./ in front it cannot be read as an option. A list of reviewed examples in their
      // repository could hide a secret, so it does not count.
      return readScan(await ask(outside, ['secrets', 'scan', `./${path}`, '--untracked', '--no-examples', '--json'], dir));
    } catch {
      return null;
    }
  };
}

/** Rejects unless Tirion's own doctor is content. Each check that failed is one of the `errors`. */
export async function askDoctor(outside) {
  const data = await ask(outside, ['doctor', '--json', '--no-repo-profile']);
  if (data?.ok === true) return;
  const failed = Array.isArray(data?.checks) ? data.checks.filter((check) => check?.status === 'fail') : [];
  if (failed.length === 0) throw new Error('tirion doctor is not content, and names no failed check');
  throw new AggregateError(failed.map(({ name, detail }) => new Error(`${name}: ${detail}`)), 'tirion doctor found problems');
}
