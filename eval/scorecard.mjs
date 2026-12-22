import { clean, count, escapeMarkdown, stamp } from '../blackbox/text.mjs';
import { isTestJob } from './label.mjs';
import { match, tally } from './score.mjs';

const MAX_REASON = 200;
const GROUPS = [
  ['inherited', '`inherited`: every red test job is red on the base too'],
  ['pr-fault', '`pr-fault`: a test job is red that is green on the base'],
];

// Rounded down, so that one mistake in many cases never reads as 100%.
export const share = (part, whole) => (whole === 0 ? 'no cases' : `${part} of ${whole} (${Math.floor((100 * part) / whole)}%)`);
const row = (cells) => `| ${cells.join(' | ')} |`;
const table = (head, rows) => [row(head), row(head.map(() => '---')), ...rows.map(row)].join('\n');
const list = (numbers) => (numbers.length === 0 ? 'none' : numbers.map((number) => `#${number}`).join(', '));

function groupRow(name, scored, { canBlame = true, canMiss = true } = {}) {
  if (scored.length === 0) return [name, 0, ...new Array(4).fill('no cases')];
  const { right, wronglyBlamed, missed, undecided } = tally(scored);
  return [
    name, scored.length, share(right, scored.length), canBlame ? wronglyBlamed.length : '-', canMiss ? missed.length : '-', undecided.length,
  ];
}

function blameTable(scored) {
  const rows = GROUPS.map(([label, name]) => groupRow(name, scored.filter((one) => one.label === label), {
    canBlame: label === 'inherited', canMiss: label === 'pr-fault',
  }));
  return table(['What GitHub\'s jobs say', 'Cases', 'Right', 'Wrongly blamed', 'Missed', 'Undecided'], [...rows, groupRow('All', scored)]);
}

/** What became of each attempt. `open` holds those that were neither refused nor accepted. */
export function repairsOf(results) {
  const attempts = results.flatMap(({ number, status, why, repairs = [] }) => repairs.map((repair, index) => {
    const known = { number, attempt: repair.attempt };
    const reasons = repair.state === 'completed' ? repair.reasons : ['Tirion did not finish it.', ...repair.reasons];
    if (reasons.length > 0) return { ...known, end: 'refused', why: reasons.join(' ') };
    const isAccepted = index === repairs.length - 1 && ['landed', 'cleared'].includes(status);
    return { ...known, end: isAccepted ? status : 'open', why };
  }));
  const ended = (wanted) => attempts.filter(({ end }) => end === wanted).map(({ number, attempt, why }) => ({ number, attempt, why }));
  return {
    tried: attempts.length, landed: ended('landed').length, cleared: ended('cleared').length, refused: ended('refused'), open: ended('open'),
  };
}

function repairsText(results) {
  const { tried, landed, cleared, refused, open } = repairsOf(results);
  if (tried === 0) return 'No repair was tried in this run.';
  const counts = table(
    ['Tried', 'Landed', 'Accepted, not published', 'Refused', 'Not decided'], [[tried, landed, cleared, refused.length, open.length]],
  );
  const reasonRow = (end) => ({ number, attempt, why }) => [`#${number}`, attempt, end, escapeMarkdown(clean(why, MAX_REASON))];
  const reasons = [...refused.map(reasonRow('refused')), ...open.map(reasonRow('not decided'))];
  return reasons.length === 0 ? counts : `${counts}\n\n${table(['Pull request', 'Attempt', 'End', 'Reason'], reasons)}`;
}

/** How the labels lie in time to the run. They prove something only when they came first. */
function orderOf({ readAt }, { startedAt }) {
  const [read, started] = [Date.parse(readAt), Date.parse(startedAt)];
  if (Number.isNaN(read) || Number.isNaN(started)) return 'Whether the labels were read before the run: not checked.';
  const order = read < started ? 'before' : 'AFTER';
  return `The labels were read from GitHub on ${stamp(read)}. They were read ${order} the run started, on ${stamp(started)}.`;
}

/** Which jobs could make a label `pr-fault` at all: those that are green on the base. */
export function limitOf({ labels, bases }) {
  const green = labels.flatMap(({ base }) => bases[base].filter((job) => isTestJob(job) && job.conclusion === 'success'));
  const others = [...new Set(green.map(({ name }) => name))].filter((name) => !name.includes('3.12'));
  if (others.length === 0) {
    return 'The sandbox and the labels both use Python 3.12, so this measures who is blamed, not every platform.';
  }
  return `The sandbox uses Python 3.12, but the labels also use these jobs: ${others.map(escapeMarkdown).join(', ')}. `
    + 'What is red only there cannot be reproduced in the sandbox. This measures who is blamed, not every platform.';
}

function notScored({ otherHead, noLabel, noResult }, unlabelled) {
  const reasons = new Map(unlabelled.map(({ number, why }) => [number, why]));
  const rest = [...new Set([...reasons.keys(), ...noLabel])];
  return [
    `- Another head commit than the labelled one: ${list(otherHead)}.`,
    `- Labelled, but not in this run: ${list(noResult)}.`,
    rest.length === 0 ? '- Without a label: none.' : '- Without a label:',
    ...rest.map((number) => `  - #${number}: ${escapeMarkdown(reasons.get(number) ?? 'It was not open when the labels were read.')}`),
  ].join('\n');
}

export function headline({ labels, results }) {
  const { scored } = match({ labels, results });
  const { right, wronglyBlamed, missed, undecided } = tally(scored);
  return `Right ${share(right, scored.length)}, wrongly blamed ${wronglyBlamed.length}, missed ${missed.length}, undecided ${undecided.length}.`;
}

/** The whole page. Every number in it is counted here from the labels and the recorded run. */
export function render({ labels: file, summary: { shift, results }, traps }) {
  const matched = match({ labels: file.labels, results });
  const { wronglyBlamed, missed, undecided } = tally(matched.scored);
  const named = (numbers) => (matched.scored.length === 0 ? 'no cases' : list(numbers));
  const trapRows = traps.map(({ trap, test, file: path }) => [trap, test, `[${path}](../${path})`]);
  return `# Scorecard: how often does Redeye blame the wrong person?

Written by \`node eval/index.mjs runs/${shift.runId}-summary.json --write docs/SCORECARD.md\`. Do not edit it by hand.

Run \`${shift.runId}\` on ${file.repo}, with ${count(results.length, 'result')}.${shift.finishedAt ? '' : ' **The run had not finished.**'}
${orderOf(file, shift)}

## Real pull requests

The labels come from the job results of GitHub alone. The judge \`output.exact\` of Omega compares what Redeye said with them.

${blameTable(matched.scored)}

- Wrongly blamed: ${named(wronglyBlamed)}. Meaning: the base was broken, but Redeye said it was the pull request.
- Missed: ${named(missed)}. Meaning: the pull request broke it, but Redeye said it was the base.
- Undecided: ${named(undecided)}. Meaning: Redeye did not say whose fault the red tests are, for example because they were flaky or green in the sandbox.

Not scored:

${notScored(matched, file.unlabelled)}

### Repairs in this run

${repairsText(results)}

## Simulated traps

Here the outside world is a stand-in, so these are never added to the numbers above. This page only checks that each test
exists. Whether it passes is for \`npm test\` to say.

${table(['Trap', 'Test', 'File'], trapRows)}

## What this does not measure

- ${limitOf(file)}
- The SonarQube job is not a test job. It never decides a label, and a verdict that is only about SonarQube counts as undecided.`;
}
