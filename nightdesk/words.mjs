import { clip, listOf, sentence } from './text.mjs';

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

// What a flight is doing during a step and after it, and what the step is called within a sentence. One that is new here is shown by its name.
const STEPS = new Map([
  ['inspector-head', { during: 'Boarding', after: 'Inspected', doing: 'Running the tests of the pull request', called: 'the test run of the pull request' }],
  ['inspector-rerun', { during: 'Inspected', doing: 'Running the red tests again, to tell flaky ones', called: 'the second test run' }],
  ['inspector-base', { during: 'Inspected', doing: 'Running the tests without the pull request, to see who broke them', called: 'the test run without the pull request' }],
  ['inspector-checks', { during: 'Inspected', doing: 'Comparing the red checks with those of the main branch', called: 'the comparison of the red checks' }],
  ['inspector-layout', { during: 'Inspected', doing: "Laying out the tests with the project's formatter", called: 'the layout of the tests' }],
  ['navigator-brief', { during: 'Diagnosing', doing: 'Gathering what is known about the failure', called: 'the briefing of the Navigator' }],
  ['navigator', { during: 'Diagnosing', doing: 'The Navigator looks for the cause', called: "the Navigator's search for the cause" }],
  ['navigator-plan', { during: 'Diagnosing', doing: 'Applying the answer of the Navigator', called: "the reading of the Navigator's answer" }],
  ['mechanic-order', { during: 'In repair', doing: 'Writing the work order', called: 'the work order for Tirion' }],
  ['mechanic-repair', { during: 'In repair', doing: 'Tirion is repairing', called: "Tirion's repair" }],
  ['mechanic-guard', { during: 'In repair', doing: 'Checking the repair for forbidden edits', called: 'the check for forbidden edits' }],
  ['inspector-proof', { during: 'Proving', doing: 'Running the tests on a fresh copy of the repair', called: 'the test run of the repair' }],
  ['reviewer', { during: 'Proving', doing: 'A separate session reads the repair', called: 'the review of the repair' }],
  ['reviewer-ruling', { during: 'Proving', doing: 'Applying the answer of the Reviewer', called: "the reading of the Reviewer's answer" }],
  ['dispatcher-push', { during: 'At the gate', doing: 'Pushing the repair to a branch of its own', called: 'the push of the repair' }],
  ['dispatcher-open', { during: 'At the gate', doing: 'Opening the fix PR', called: 'the opening of the fix PR' }],
  ['dispatcher-gate', { during: 'At the gate', doing: 'Waiting for the SonarQube gate', called: 'the wait for the SonarQube gate' }],
  ['dispatcher-verify', { during: 'At the gate', doing: 'Waiting for the checks of GitHub on the repair', called: 'the wait for the checks of GitHub' }],
  ['dispatcher-comment', { during: 'At the gate', doing: 'Linking the fix on the original PR', called: 'the link on the original PR' }],
  ['tower-debrief', { doing: 'Debriefing', called: 'the debriefing' }],
]);

export function stepWords(step) {
  const name = clip(step, 60) || 'unnamed step';
  return STEPS.get(step) ?? { during: clip(name, LONGEST), doing: name, called: name };
}

const brokenWords = (names, one, several) => (names.length === 1 ? `${one}: ${names[0]}` : `${several}, the first: ${names[0]}`);

/** What was red when the pull request came in, as one sentence, or '' when the record names nothing. */
export function brokenOf({ failures, failedChecks }) {
  const [lint, failed] = [true, false].map((isLint) => listOf(failures).map(String).filter((name) => name.startsWith('lint.') === isLint));
  const tests = failed.map((test) => clip(test.split(' > ').at(-1), 80));
  const findings = lint.map((name) => clip(name.slice('lint.'.length).replace(' > ', ' in '), 100));
  const told = [
    tests.length > 0 && sentence(brokenWords(tests, 'The test that failed', `${tests.length} tests failed`)),
    findings.length > 0 && sentence(brokenWords(findings, 'What a linter found', `Linters found ${findings.length} faults`)),
  ].filter(Boolean);
  if (told.length > 0) return told.join(' ');
  const checks = listOf(failedChecks).map((name) => clip(name, 80));
  return checks.length > 0 ? sentence(brokenWords(checks, 'The check that was red', `${checks.length} checks were red`)) : '';
}
