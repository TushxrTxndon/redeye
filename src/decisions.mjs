import { byCodeUnit } from './order.mjs';

const distinct = (values) => [...new Set(values)];

/** A flight is held by tests that fail on the base too or, when our own runs were clean, by red checks. */
function problem({ failures = [], failedChecks = [], notes = [] }) {
  const [noun, names] = failures.length > 0 ? ['test', failures] : ['check', failedChecks];
  return { noun, names: names.toSorted(byCodeUnit), notes: notes.toSorted(byCodeUnit) };
}

function toStop(group) {
  const { noun, names } = problem(group[0]);
  return {
    cause: group[0].notes?.[0] ?? null,
    noun,
    names,
    flights: distinct(group.map(({ number }) => number)),
    bases: distinct(group.flatMap(({ base }) => base ?? [])),
  };
}

/**
 * The held pull requests by what holds them, biggest group first. The base commit is told but does not divide:
 * the base branch moves during a night, and stays broken for the same reason.
 */
export function groundStops(results) {
  const held = results.filter(({ status }) => status === 'holding');
  const groups = Map.groupBy(held, (result) => JSON.stringify(problem(result)));
  return [...groups.values()].map(toStop).toSorted((a, b) => b.flights.length - a.flights.length);
}
