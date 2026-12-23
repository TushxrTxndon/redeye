import { isTestPath, parseDiff } from '../src/guards.mjs';
import { shortPatch } from './diff.mjs';
import { isRecord, listOf } from './text.mjs';
import { brokenOf, gateWord } from './words.mjs';

/** The sum of a number over all repairs, or null when one of them does not have it: half a sum would be a wrong one. */
function sumOf(repairs, key) {
  const values = repairs.map((repair) => repair[key]);
  return values.length > 0 && values.every((value) => Number.isFinite(value) && value >= 0) ? values.reduce((sum, value) => sum + value, 0) : null;
}

const PATCH_KEPT = 6000; // src/repairs.mjs keeps no more of a patch than that

const lacksCoverage = ({ refusedBy, gate }) =>
  refusedBy === 'Dispatcher' && listOf(gate?.conditions).some((condition) => condition?.metric === 'new_coverage');

/** Whether a patch is known to touch no test. One that is missing or was cut does not show it. */
function isWithoutTests(patch) {
  if (typeof patch !== 'string' || patch.length >= PATCH_KEPT) return false;
  const paths = parseDiff(patch).flatMap(({ path, oldPath }) => [path, oldPath]).filter(Boolean);
  return paths.length > 0 && !paths.some(isTestPath);
}

/** Whether SonarQube sent the try before the last one back for its untested lines, and the last one added no test. */
function isStillUntested(repairs) {
  const [before, last] = repairs.slice(-2);
  return Boolean(last) && lacksCoverage(before) && isWithoutTests(last.patch);
}

/** Whether the draft has a test of its own: true, false, or null when the record does not show it. A changed test file alone can be a new layout. */
function hasOwnTest({ fix }, inDraft) {
  if (isRecord(fix) && fix.newTest) return true;
  return inDraft.length > 0 && inDraft.every(({ patch }) => isWithoutTests(patch)) ? false : null;
}

/** The numbers and the change on the ticket of a flight. A draft holds the last repair and those before it that were refused once they were published. */
export function ticketOf(result) {
  const repairs = listOf(result.repairs).filter(isRecord);
  const inDraft = repairs.filter(({ refusedBy }, index) => index === repairs.length - 1 || refusedBy === 'Dispatcher');
  const patch = inDraft.at(-1)?.patch;
  const { lines: change, rest } = typeof patch === 'string' && patch.trim() ? shortPatch(patch.trimEnd()) : { lines: [], rest: 0 };
  return {
    broken: brokenOf(result) || 'The record does not name what was broken.',
    attempts: repairs.length,
    lines: sumOf(inDraft, 'lines'),
    seconds: sumOf(repairs, 'seconds'),
    gate: isRecord(result.gate) ? gateWord(result.gate.state) : null,
    change,
    rest,
    isCut: typeof patch === 'string' && patch.length >= PATCH_KEPT,
    isOnTop: inDraft.length > 1,
    isStillUntested: isStillUntested(repairs),
    hasOwnTest: hasOwnTest(result, inDraft),
    refusals: repairs.slice(0, -1).filter(({ gate }) => gate?.state === 'failed').length, // by SonarQube, before the last try
  };
}
