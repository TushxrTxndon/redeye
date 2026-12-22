import { end, go } from './flight.mjs';
import { navigatorRequest, readAdvice } from './orders.mjs';

/** The steps around the Navigator, the agent that reads a failure before the Mechanic gets to work on it. */
export function createNavigator({ git, recall, budget }) {
  /** Every attempt starts here, so this is where a budget that is used up ends the flight. */
  async function brief(file) {
    const refusal = budget.refusal(file.flight.id);
    if (refusal) return end(file, 'diverted', refusal);
    const { failures, issues, paths } = file;
    const changes = await git.changes(file.base, file.flight.sha);
    const lessons = await recall([...failures, ...issues, ...paths]);
    return go(file, 'navigate', { advice: null, request: navigatorRequest({ ...file, changes, lessons }) });
  }

  /** Advice is a help and not a condition: without a clear answer the Mechanic works from the failure alone. */
  function plan(file, answer) {
    const { fixable = true, ...advice } = readAdvice(answer) ?? {};
    if (!fixable) return end(file, 'diverted', advice.cause);
    return go(file, 'order', { advice: advice.cause ? advice : null });
  }

  return { brief, plan };
}
