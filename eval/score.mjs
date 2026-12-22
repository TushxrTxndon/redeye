import {
  createOmega, defineWorkflow, outputStep, tool, toolStep, workflowEdge, WorkflowEvalRunner,
} from '@future-agi/omega-core';

/**
 * What Redeye said about whose fault it is. A status in this table decides alone, any other one leaves it to the verdict.
 * A flight that blames the pull request does so whether or not the repair landed.
 */
const CALLS = new Map([
  ['holding', 'inherited'],
  ['turbulence', 'undecided'],
  ['inherited', 'inherited'],
  ['pr-fault', 'pr-fault'],
  ['flaky', 'undecided'],
  ['cannot-run', 'undecided'],
  ['green', 'undecided'], // the red job could not be reproduced
  ['gate', 'undecided'], // only about SonarQube, which the labels leave out
  ['none', 'undecided'], // the flight ended before there was a verdict
]);

export function callOf({ status, verdict }) {
  const call = CALLS.get(status) ?? CALLS.get(verdict ?? 'none');
  if (!call) throw new Error(`eval/score.mjs does not say what the verdict ${verdict} means`);
  return call;
}

const numbersOf = (items) => items.map(({ number }) => number);

/** Puts each result beside its label. A result for another commit than the labelled one says nothing about the label. */
export function match({ labels, results }) {
  const labelled = new Map(labels.map((label) => [label.number, label]));
  const isLabelled = ({ number }) => labelled.has(number);
  const isSameHead = ({ number, sha }) => labelled.get(number).sha === sha;
  const known = results.filter(isLabelled);
  const flown = new Set(numbersOf(known));
  return {
    scored: known.filter(isSameHead).map((result) => ({
      number: result.number, status: result.status, verdict: result.verdict ?? null,
      label: labelled.get(result.number).label, call: callOf(result),
    })),
    otherHead: numbersOf(known.filter((result) => !isSameHead(result))),
    noLabel: numbersOf(results.filter((result) => !isLabelled(result))),
    noResult: numbersOf(labels).filter((number) => !flown.has(number)),
  };
}

export function tally(scored) {
  const having = (accepts) => numbersOf(scored.filter(accepts));
  return {
    right: having(({ label, call }) => call === label).length,
    wronglyBlamed: having(({ label, call }) => label === 'inherited' && call === 'pr-fault'),
    missed: having(({ label, call }) => label === 'pr-fault' && call === 'inherited'),
    undecided: having(({ call }) => call === 'undecided'),
  };
}

export const scoreNight = ({ labels, results }) => tally(match({ labels, results }).scored);

function createRunner() {
  const say = tool({
    name: 'say-whose-fault',
    description: 'Tells what Redeye said about whose fault it is',
    inputSchema: { type: 'object', additionalProperties: true },
    annotations: { idempotent: true },
    execute: callOf,
  });
  const { workflow } = defineWorkflow({
    id: 'whose-fault',
    name: 'Whose fault',
    // The judge compares the whole output, and a tool's own output has more in it than the word.
    steps: [toolStep('say', say), outputStep('word', { inputFrom: 'nodes.say.content' })],
    entryNodeIds: ['say'],
    outputNodeId: 'word',
    edges: [workflowEdge('say', 'word')],
  });
  return new WorkflowEvalRunner({ runtime: createOmega({ tools: [say] }).runtime, workflow });
}

/** Runs the recorded results as a suite of Omega and resolves to the numbers of the pull requests its judge passed. */
export async function judgeWithOmega(scored) {
  if (scored.length === 0) return [];
  const { caseResults } = await createRunner().runSuite({
    id: 'blame',
    name: 'Whose fault, against the job results of GitHub',
    cases: scored.map(({ number, status, verdict, label }) => ({
      id: `pr${number}`, input: { status, verdict }, judges: [{ kind: 'output.exact', params: { text: label } }],
    })),
  });
  return numbersOf(scored.filter((_, index) => caseResults[index].passed));
}
