import { clip, isRecord, listOf } from './text.mjs';

const NOT_RUN = 'not run';
const NOT_CHECKED = 'not checked';
const NO_RESULT = 'no result';
const BY_VERDICT = new Map([
  ['pr-fault', { base: 'pass', head: 'fail', again: 'fail' }],
  ['flaky', { base: NOT_RUN, head: 'fail', again: 'differs' }],
  ['green', { base: NOT_RUN, head: 'pass', again: NOT_RUN }],
  ['gate', { base: NOT_RUN, head: 'pass', again: NOT_RUN }],
]);
// How the judge says which run could not be used, in the order of the runs.
const UNUSABLE = [
  ['The head run could not be used', { base: NOT_RUN, head: NO_RESULT, again: NOT_RUN }],
  ['no usable rerun', { base: NOT_RUN, head: 'fail', again: NO_RESULT }],
  ['without a usable base run', { base: NO_RESULT, head: 'fail', again: 'fail' }],
];
// A repair is refused as well when a test that ran before it is gone.
const GONE = /^(?:Did not run after the repair|No longer runs|Fewer tests ran)\b/;
const UNKNOWN = { base: NOT_CHECKED, head: NOT_CHECKED, again: NOT_CHECKED };

function before({ verdict, failures, why }) {
  // Without a broken test of our own only the names of the red checks were compared.
  if (verdict === 'inherited') return listOf(failures).length > 0 ? { base: 'fail', head: 'fail', again: 'fail' } : BY_VERDICT.get('green');
  // The base cannot pass a test that it does not have.
  const isNew = /\bnew in this pull request\b/.test(why) && !/\bpass(?:es)? on the base\b/.test(why);
  if (verdict === 'pr-fault' && isNew) return { base: 'no such test', head: 'fail', again: 'fail' };
  if (verdict === 'cannot-run') return UNUSABLE.find(([words]) => String(why).includes(words))?.[1] ?? UNKNOWN;
  return BY_VERDICT.get(verdict) ?? UNKNOWN;
}

/** The Reviewer and the Dispatcher see only what the tests let through, and the Mechanic's guard comes before them. */
function afterwards({ status, repairs, fix }) {
  const last = listOf(repairs).filter(isRecord).at(-1);
  if (!last) return NOT_RUN;
  if (['landed', 'cleared'].includes(status) || isRecord(fix) || ['Reviewer', 'Dispatcher'].includes(last.refusedBy)) return 'pass';
  if (last.refusedBy === 'Mechanic') return NOT_RUN;
  if (last.refusedBy !== 'Inspector') return NOT_CHECKED;
  const reasons = listOf(last.reasons).map((reason) => clip(reason));
  if (reasons.some((reason) => reason.includes('run could not be used'))) return NO_RESULT;
  return reasons.length > 0 && reasons.every((reason) => GONE.test(reason)) ? 'tests missing' : 'fail';
}

/** The four runs of the tests, as [name, word]. */
export function fourRuns(result) {
  const { base, head, again } = before(result);
  return [['base', base], ['PR', head], ['again', again], ['repaired', afterwards(result)]];
}
