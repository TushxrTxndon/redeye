import { newTestNote } from '../src/decisions.mjs';
import { checkDiff, isTestPath, parseDiff } from '../src/guards.mjs';
import { clip, count, isRecord, listOf } from './text.mjs';
import { gateWord } from './words.mjs';

const NOT_CHECKED = 'not checked';
const TIMES = new Map([[1, 'once'], [2, 'twice']]);

/** Whether the repair touched tests and settings, as its saved patch shows. A patch can be cut or missing, and then it shows nothing. The test file that Tirion added has a sentence of its own. */
function touchedBy({ patch, files, lines }, newTest) {
  const changed = typeof patch === 'string' ? parseDiff(patch) : [];
  const kept = changed.reduce((sum, { added, removed }) => sum + added.length + removed.length, 0);
  if (changed.length !== files || kept !== lines) return '; tests and settings: not checked';
  const tests = changed.some(({ path, oldPath }) => [path, oldPath].some((name) => name && name !== newTest && isTestPath(name)));
  const settings = checkDiff(changed, { allowTests: true }).some((reason) => reason.endsWith(': protected path'));
  return `, ${tests ? 'with' : 'no'} ${newTest ? 'existing tests' : 'tests'} and ${settings ? 'with' : 'no'} settings`;
}

function limitsOf(repair, isOnTop, newTest) {
  const { files, lines } = repair;
  if (!(Number.isInteger(files) && files > 0 && Number.isInteger(lines))) return NOT_CHECKED;
  const where = isOnTop ? ' on top of an earlier repair' : '';
  return `Changed ${count(lines, 'line')} in ${count(files, 'file')}${where}${touchedBy(repair, newTest)}`;
}

function testsOf({ ran, proofs, stillRed }) {
  const isKnown = [ran, proofs].every((number) => Number.isInteger(number) && number > 0) && Array.isArray(stillRed);
  if (!isKnown) return NOT_CHECKED;
  const tests = `${ran.toLocaleString('en-US')} ${ran === 1 ? 'test' : 'tests'}`;
  const often = `${TIMES.get(proofs) ?? `${proofs} times`} on the commit that was published`;
  const red = stillRed.length;
  if (red === 0) return `${tests} passed ${often}`;
  return `${tests} ran ${often}; ${red} ${red === 1 ? 'is' : 'are'} red on the base too, and no other test failed`;
}

function gateOf(gate, commit) {
  if (!gate?.state) return NOT_CHECKED;
  if (gate.state !== 'passed') return `The quality gate ${gateWord(gate.state)}`;
  return gate.sha === commit ? `Quality gate passed on ${clip(commit).slice(0, 8)}` : NOT_CHECKED;
}

/**
 * How the published repair of a flight with a `fix` was checked, as [check, what was found]. Each claim needs a saved
 * value about the very commit that was published: a later attempt can have been refused before it was pushed.
 */
export function repairChecks({ status, fix, repairs, ran, proofs, stillRed, ci }) {
  const commit = fix.sha;
  const all = listOf(repairs).filter(isRecord);
  const at = commit ? all.findLastIndex((repair) => repair.commit === commit) : -1;
  const published = all[at] ?? {};
  const isLast = at >= 0 && at === all.length - 1;
  // What the Dispatcher refused was in the draft already, and the next attempt went on from there.
  const isOnTop = all.slice(0, Math.max(0, at)).some(({ refusedBy }) => refusedBy === 'Dispatcher');
  const hasChecks = commit && ci?.sha === commit && Array.isArray(ci.alsoRedOnBase);
  return [
    ['Limits', [limitsOf(published, isOnTop, fix.newTest), newTestNote({ fix })].filter(Boolean).join('. ')],
    ['Secrets', published.secretsScan === 'clean' ? "Tirion's secrets scan: clean" : NOT_CHECKED],
    // The flight keeps only the numbers of its newest attempt.
    ['Tests', isLast ? testsOf({ ran, proofs, stillRed }) : NOT_CHECKED],
    ['Review', status === 'landed' ? 'A separate Tirion session that cannot edit called the change honest' : NOT_CHECKED],
    ['SonarQube', gateOf(published.gate, commit)],
    ['GitHub', hasChecks ? 'No check is red that is green on the base' : NOT_CHECKED],
  ];
}
