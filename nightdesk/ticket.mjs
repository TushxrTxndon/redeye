import { shortPatch } from './diff.mjs';
import { clip, isRecord, listOf } from './text.mjs';
import { gateWord } from './words.mjs';

/** The sum of a number over all repairs, or null when one of them does not have it: half a sum would be a wrong one. */
function sumOf(repairs, key) {
  const values = repairs.map((repair) => repair[key]);
  return values.length > 0 && values.every((value) => Number.isFinite(value) && value >= 0) ? values.reduce((sum, value) => sum + value, 0) : null;
}

const PATCH_KEPT = 6000; // src/repairs.mjs keeps no more of a patch than that
const shortName = (test) => clip(String(test).split(' > ').at(-1), 80);

/** What was broken, in one sentence. */
function brokenOf(result) {
  const failures = listOf(result.failures);
  const [names, what] = failures.length > 0 ? [failures.map(shortName), 'Broken'] : [listOf(result.failedChecks).map((name) => clip(name, 80)), 'Red'];
  if (names.length === 0) return 'The record does not name what was broken.';
  const more = names.length > 1 ? ` and ${names.length - 1} more` : '';
  return `${what} when it came in: ${names[0]}${more}.`;
}

/** The numbers and the change on the ticket of a flight. A draft holds the last repair and those before it that were refused once they were published. */
export function ticketOf(result) {
  const repairs = listOf(result.repairs).filter(isRecord);
  const inDraft = repairs.filter(({ refusedBy }, index) => index === repairs.length - 1 || refusedBy === 'Dispatcher');
  const patch = inDraft.at(-1)?.patch;
  const { lines: change, rest } = typeof patch === 'string' && patch.trim() ? shortPatch(patch.trimEnd()) : { lines: [], rest: 0 };
  return {
    broken: brokenOf(result),
    attempts: repairs.length,
    lines: sumOf(inDraft, 'lines'),
    seconds: sumOf(repairs, 'seconds'),
    gate: isRecord(result.gate) ? gateWord(result.gate.state) : null,
    change,
    rest,
    isCut: typeof patch === 'string' && patch.length >= PATCH_KEPT,
    isOnTop: inDraft.length > 1,
  };
}
