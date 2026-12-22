import { accrueSpend, evaluateSpendBudget, ZERO_SPEND } from '@future-agi/omega-core';

// Omega counts tokens and prices them. Tirion's estimate has a price already, so each millionth of a dollar goes in as
// one token that costs just that.
const UNIT = 'usd-micro';
const PRICES = { [UNIT]: { inputPerMillionUsd: 1, outputPerMillionUsd: 1 } };
// Nobody knows what the next call will use. The least it can use is enough to refuse it once a limit is reached.
const NEXT_CALL = { inputTokens: 1, reservedOutputTokens: 0, totalTokens: 1, usd: 1e-6 };

/**
 * The estimate in what `tirion --format result-json` wrote, in millionths of a dollar at list prices, or null. It is the
 * total of the whole session, so it also holds a run that was killed before it could write a result.
 */
export function estimateIn(text) {
  try {
    const used = JSON.parse(text).usage.session.estimated_usd_micros;
    return Number.isFinite(used) && used >= 0 ? used : null;
  } catch {
    return null;
  }
}

const spentOn = (rows) => rows.reduce((spent, { usdMicros }) => accrueSpend(spent, { inputTokens: usdMicros ?? 0 }, UNIT, PRICES), ZERO_SPEND);
const dollars = (usd) => `$${usd.toFixed(2)}`;

function describeUse({ usd }, limitUsd) {
  const limit = limitUsd === null ? '' : ` of ${dollars(limitUsd)}`;
  return `about ${dollars(usd)}${limit}, estimated at list prices`;
}

/** What the models used in a shift, to stand after "Used by the models:", or null when an older Redeye did not count it. */
export function describeSpend({ budget, spend }) {
  if (!budget) return null;
  const unknown = spend.filter(({ usdMicros }) => usdMicros === null).length;
  const gap = unknown > 0 ? `, not known for ${unknown} of ${spend.length} runs` : '';
  return `${describeUse(spentOn(spend), budget.nightUsd)}${gap}`;
}

/** `rows` holds what each run used, { flight, run, usdMicros }, and `save` puts them on disk. */
export function createBudget({ limits, rows = [], save = () => {}, log }) {
  const { flightUsd, nightUsd } = limits ?? { flightUsd: null, nightUsd: null };

  /** `run` names a session that can be resumed: its next total takes the place of the last one. */
  function note({ flight = null, run = null, usdMicros = null }) {
    if (usdMicros === null) log('tower', 'spend-unknown', flight ? { flight } : {});
    const known = run && rows.find((row) => row.flight === flight && row.run === run);
    if (known) known.usdMicros = usdMicros ?? known.usdMicros;
    else rows.push({ flight, run, usdMicros });
    save();
  }

  function refuse(whose, used, limitUsd) {
    const spent = spentOn(used);
    const { status } = evaluateSpendBudget({ policy: { maxRunUsd: limitUsd ?? undefined }, spent, estimate: NEXT_CALL });
    return status === 'ok' ? null : `The budget for ${whose} is used up: ${describeUse(spent, limitUsd)}.`;
  }

  /** Why no new attempt may start for this flight, or null when one may. */
  const refusal = (flight) =>
    refuse('one pull request', rows.filter((row) => row.flight === flight), flightUsd) ?? refuse('the night', rows, nightUsd);

  /** The same thinker, with every thought noted. Only the Announcer thinks for no flight. */
  const counted = (thinker, flight = null) => ({
    ...thinker,
    generate: (request) => thinker.generate({ ...request, onSpend: (usdMicros) => note({ flight, usdMicros }) }),
  });

  return { note, refusal, counted };
}
