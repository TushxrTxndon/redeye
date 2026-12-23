import { isRed, redNames } from '../blackbox/jobs.mjs';

// As in eval/label.mjs: such a job ended without saying anything about the code. Null is one that still runs.
const NO_RESULT = new Set([null, 'cancelled', 'stale']);
// It judges only what is new, so red on the base and red on the pull request are two different findings.
const SONAR = /sonar/i;

/** Whether a check says anything about the code. */
export const isDecided = (check) => isRed(check) || check.conclusion === 'success';

/** The names of the checks that have no result, or not yet. */
export function silentNames(checks) {
  const decided = new Set(checks.filter(isDecided).map(({ name }) => name));
  const silent = checks.filter(({ name, conclusion }) => NO_RESULT.has(conclusion) && !decided.has(name));
  return [...new Set(silent.map(({ name }) => name))];
}

/** Where a red check belongs, by what the checks of the same name said on the base. */
function placeOf(name, baseChecks) {
  const results = new Set(baseChecks.filter((check) => check.name === name && isDecided(check)).map((check) => isRed(check)));
  if (results.size === 0) return 'missing';
  if (results.size > 1) return 'unclear';
  if (results.has(false)) return 'own';
  return SONAR.test(name) ? 'unclear' : 'shared';
}

function verdictOf({ own, missing, unclear, silent }) {
  if (own.length > 0) return 'own';
  return missing.length + unclear.length + silent.length > 0 ? 'unknown' : 'inherited';
}

/** Whose fault the red checks are: `own`, `inherited` or `unknown`, with the names that led there. */
export function judge(checks, { checks: baseChecks, isSame = false, isStandIn = false }) {
  const names = { own: [], shared: [], missing: [], unclear: [], silent: silentNames(checks) };
  for (const name of redNames(checks)) names[placeOf(name, baseChecks)].push(name);
  return { ...names, verdict: verdictOf(names), isSame, isStandIn, isUntested: !baseChecks.some(isDecided) };
}
