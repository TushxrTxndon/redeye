import { byCodeUnit } from './order.mjs';
import { nameSome } from './orders.mjs';

const sortedUnique = (ids) => [...new Set(ids)].sort(byCodeUnit);
/** Those of `ids` that `others` has too, or with `without` those that it lacks. A suite can have thousands. */
function within(ids, others) {
  const known = new Set(others);
  return ids.filter((id) => known.has(id));
}
function without(ids, others) {
  const known = new Set(others);
  return ids.filter((id) => !known.has(id));
}
const count = (number, noun) => `${number} ${noun}${number === 1 ? '' : 's'}`;
const result = (verdict, failures, why) => ({ verdict, failures: sortedUnique(failures), why });

function blame(ids, base) {
  const say = (some, one, many) => (some.length > 0 ? [`${nameSome(some, 1)} ${some.length === 1 ? one : many}.`] : []);
  return [
    ...say(within(ids, base.passed), 'passes on the base and failed twice here', 'pass on the base and failed twice here'),
    ...say(
      without(ids, base.passed),
      'is new in this pull request and failed twice', 'are new in this pull request and failed twice',
    ),
  ].join(' ');
}

export function judge({ head, rerun, base }) {
  if (head.error) return result('cannot-run', [], `The head run could not be used: ${head.error}.`);
  if (!head.failed.length) return result('green', [], `All ${count(head.ran, 'test')} that ran on the head passed.`);

  const failedOnHead = count(head.failed.length, 'test');
  if (!rerun || rerun.error) {
    return result('cannot-run', [], `The head run had ${failedOnHead} failing, but there is no usable rerun to confirm it.`);
  }
  const stable = head.failed.filter((id) => rerun.failed.includes(id));
  if (!stable.length) {
    const changed = [...head.failed, ...rerun.failed];
    return result('flaky', changed, `The head run had ${failedOnHead} failing and none of them failed in both runs.`);
  }
  if (!base || base.error) {
    return result('cannot-run', [], `${count(stable.length, 'test')} failed twice on the head, but blame cannot be proven without a usable base run.`);
  }
  const added = without(stable, base.failed);
  if (added.length) {
    return result('pr-fault', added, blame(added, base));
  }
  return result('inherited', stable, `All ${count(stable.length, 'stable failure')} also failed on the base.`);
}

/** `baseFailed` are the tests that are red on the base: only those may stay red. No test may disappear. */
export function proves({ before, after, target, baseFailed }) {
  const broken = [['before', before], ['after', after]]
    .filter(([, run]) => run.error)
    .map(([label, run]) => `The ${label} run could not be used: ${run.error}.`);
  if (broken.length) return { ok: false, reasons: broken, stillRed: [] };

  const ranAfter = [...after.passed, ...after.failed];
  const gone = without(target, ranAfter);
  const lost = without(without([...before.passed, ...before.failed], target), ranAfter);
  const otherRed = without(after.failed, target);
  const redTwice = within(otherRed, before.failed);
  const reasons = [
    ['Still failing', within(target, after.failed)],
    ['Did not run after the repair', gone],
    ['No longer runs', lost],
    ['Newly failing', without(otherRed, before.failed)],
    ['Red before and after, but not on the base', without(redTwice, baseFailed)],
  ].filter(([, ids]) => ids.length > 0).map(([what, ids]) => `${what}: ${nameSome(ids)}.`);
  // Tests can share an id, so one can be gone although no name is.
  if (gone.length + lost.length === 0 && after.ran < before.ran) {
    reasons.push(`Fewer tests ran: ${after.ran} after, ${before.ran} before.`);
  }
  return { ok: !reasons.length, reasons, stillRed: within(redTwice, baseFailed) };
}
