import { byCodeUnit } from './order.mjs';

const sortedUnique = (ids) => [...new Set(ids)].sort(byCodeUnit);
const without = (ids, excluded) => ids.filter((id) => !excluded.includes(id));
const count = (number, noun) => `${number} ${noun}${number === 1 ? '' : 's'}`;
const result = (verdict, failures, why) => ({ verdict, failures: sortedUnique(failures), why });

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
    return result('pr-fault', added, `${added.length} of ${count(stable.length, 'stable failure')} did not fail on the base.`);
  }
  return result('inherited', stable, `All ${count(stable.length, 'stable failure')} also failed on the base.`);
}

export function proves({ before, after, target }) {
  const broken = [['before', before], ['after', after]]
    .filter(([, run]) => run.error)
    .map(([label, run]) => `The ${label} run could not be used: ${run.error}.`);
  if (broken.length) return { ok: false, reasons: broken };

  const reasons = [];
  const remaining = target.filter((id) => after.failed.includes(id));
  if (remaining.length) reasons.push(`Still failing: ${remaining.join(', ')}.`);
  const added = without(after.failed, [...before.failed, ...target]);
  if (added.length) reasons.push(`Newly failing: ${added.join(', ')}.`);
  if (after.ran < before.ran) reasons.push(`Fewer tests ran: ${after.ran} after, ${before.ran} before.`);
  return { ok: !reasons.length, reasons };
}
