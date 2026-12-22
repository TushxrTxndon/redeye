import { clip } from './text.mjs';

// The words of src/board.mjs, in its counting order. Each key also names the colour in style.css.
const RESULTS = new Map([
  ['landed', 'Landed'],
  ['cleared', 'Cleared'],
  ['holding', 'Holding'],
  ['turbulence', 'Turbulence'],
  ['diverted', 'Diverted'],
  ['on-time', 'On time'],
  ['rebooked', 'Rebooked'],
]);
const LONGEST = 20; // letters that fit on the board of a phone

/** How a flight ended, as { status, tone }. A status that is new here is shown by its name. */
export function wordFor(result) {
  if (RESULTS.has(result)) return { status: RESULTS.get(result), tone: result };
  return { status: clip(result, LONGEST) || 'Unknown', tone: 'unknown' };
}

const GATES = new Map([
  ['passed', 'passed'], ['failed', 'failed'], ['timeout', 'timed out'], ['none', 'gave no result'], ['pending', 'still pending'],
]);

/** The state of a SonarQube gate, to stand after "The gate". A state that is new here is shown by its name. */
export const gateWord = (state) => GATES.get(state) ?? (clip(state, 60) || 'unknown');

// What a flight is doing during a step and after it. A step that is new here is shown by its name.
const STEPS = new Map([
  ['inspector-head', { during: 'Boarding', after: 'Inspected', doing: 'Running the tests of the pull request' }],
  ['inspector-rerun', { during: 'Inspected', doing: 'Running the red tests again, to tell flaky ones' }],
  ['inspector-base', { during: 'Inspected', doing: 'Running the tests without the pull request, to see who broke them' }],
  ['inspector-checks', { during: 'Inspected', doing: 'Comparing the red checks with those of the main branch' }],
  ['navigator-brief', { during: 'Diagnosing', doing: 'Gathering what is known about the failure' }],
  ['navigator', { during: 'Diagnosing', doing: 'The Navigator looks for the cause' }],
  ['navigator-plan', { during: 'Diagnosing', doing: 'Applying the answer of the Navigator' }],
  ['mechanic-order', { during: 'In repair', doing: 'Writing the work order' }],
  ['mechanic-repair', { during: 'In repair', doing: 'Tirion is repairing' }],
  ['mechanic-guard', { during: 'In repair', doing: 'Checking the repair for forbidden edits' }],
  ['inspector-proof', { during: 'Proving', doing: 'Running the tests on a fresh copy of the repair' }],
  ['reviewer', { during: 'Proving', doing: 'A separate session reads the repair' }],
  ['reviewer-ruling', { during: 'Proving', doing: 'Applying the answer of the Reviewer' }],
  ['dispatcher-push', { during: 'At the gate', doing: 'Pushing the repair to a branch of its own' }],
  ['dispatcher-open', { during: 'At the gate', doing: 'Opening the fix PR' }],
  ['dispatcher-gate', { during: 'At the gate', doing: 'Waiting for the SonarQube gate' }],
  ['dispatcher-verify', { during: 'At the gate', doing: 'Waiting for the checks of GitHub on the repair' }],
  ['dispatcher-comment', { during: 'At the gate', doing: 'Linking the fix on the original PR' }],
  ['tower-debrief', { doing: 'Debriefing' }],
]);

export function stepWords(step) {
  const name = clip(step, 60) || 'unnamed step';
  return STEPS.get(step) ?? { during: clip(name, LONGEST), doing: name };
}
