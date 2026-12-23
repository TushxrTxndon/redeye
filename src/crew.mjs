import { join } from 'node:path';
import { defineWorkflow, toolStep, workflowEdge, workflowLoopEdge } from '@future-agi/omega-core';
import { createBudget } from './budget.mjs';
import { createDispatcher } from './dispatcher.mjs';
import { answerStep, outputIn, readCheckpoint, runDurably, textAgent } from './durable.mjs';
import { debrief, openFile, withDefaults } from './flight.mjs';
import { createFormatter } from './formatter.mjs';
import { createHandoffLog } from './handoffs.mjs';
import { createInspector } from './inspector.mjs';
import { createNavigator } from './navigator.mjs';
import { NAVIGATOR, REVIEWER } from './orders.mjs';
import { createRepairs } from './repairs.mjs';

const DESCRIPTIONS = {
  'inspector-head': 'Runs the tests on the head of the PR',
  'inspector-rerun': 'Runs red tests again, to tell flaky ones',
  'inspector-base': 'Runs the tests on the base, to see who broke them',
  'inspector-checks': 'Compares red GitHub checks with those of the base',
  'inspector-layout': "Lets the project's formatter lay out the tests of the PR",
  'navigator-brief': 'Gathers the failure, the diff and earlier lessons for the Navigator',
  'navigator-plan': 'Applies the answer of the Navigator',
  'mechanic-order': 'Prepares a clean tree and a work order',
  'mechanic-repair': 'Lets Tirion edit the tree',
  'mechanic-guard': 'Refuses edits that cheat, then commits the rest locally',
  'inspector-proof': 'Runs the tests on the commit',
  'reviewer-ruling': 'Applies the answer of the Reviewer',
  'dispatcher-push': 'Pushes the fix to its own branch',
  'dispatcher-open': 'Opens the draft PR',
  'dispatcher-gate': 'Waits for the SonarQube gate',
  'dispatcher-verify': 'Waits for the checks of GitHub on the fix',
  'dispatcher-comment': 'Links the fix on the original PR',
  'tower-debrief': 'Ends the flight or orders another repair',
};
// [from, the step's `next`, to]. A step that asks for anything else goes to the debrief.
const ROUTES = [
  ['inspector-head', 'rerun', 'inspector-rerun'],
  ['inspector-head', 'checks', 'inspector-checks'],
  ['inspector-rerun', 'baseline', 'inspector-base'],
  ['inspector-base', 'layout', 'inspector-layout'],
  ['inspector-layout', 'brief', 'navigator-brief'],
  ['inspector-layout', 'proof', 'inspector-proof'],
  ['inspector-checks', 'brief', 'navigator-brief'],
  ['navigator-brief', 'navigate', 'navigator'],
  ['navigator-plan', 'order', 'mechanic-order'],
  ['mechanic-order', 'repair', 'mechanic-repair'],
  ['mechanic-repair', 'guard', 'mechanic-guard'],
  ['mechanic-guard', 'proof', 'inspector-proof'],
  ['inspector-proof', 'review', 'reviewer'],
  ['reviewer-ruling', 'push', 'dispatcher-push'],
  ['dispatcher-push', 'open', 'dispatcher-open'],
  ['dispatcher-open', 'gate', 'dispatcher-gate'],
  ['dispatcher-gate', 'comment', 'dispatcher-verify'],
  ['dispatcher-verify', 'comment', 'dispatcher-comment'],
];
const DEBRIEFED = [
  'inspector-head', 'inspector-rerun', 'inspector-base', 'inspector-checks', 'navigator-brief', 'navigator-plan',
  'mechanic-order', 'mechanic-guard', 'inspector-proof', 'reviewer-ruling', 'dispatcher-push', 'dispatcher-open', 'dispatcher-gate', 'dispatcher-verify', 'dispatcher-comment',
];
// A step gets the output of the one before it. These need more than that.
const ARGUMENTS = {
  // On a later pass Omega still offers the loop's first step what came before the loop.
  'navigator-brief': {
    again: '{{nodes.tower-debrief.content}}', tests: '{{nodes.inspector-layout.content}}', sonar: '{{nodes.inspector-checks.content}}',
  },
  'navigator-plan': { file: '{{nodes.navigator-brief.content}}', answer: '{{nodes.navigator.content}}' },
  // Only the first pass can come here without the Mechanic.
  'inspector-proof': { file: '{{nodes.mechanic-guard.content}}', tests: '{{nodes.inspector-layout.content}}' },
  'reviewer-ruling': { file: '{{nodes.inspector-proof.content}}', answer: '{{nodes.reviewer.content}}' },
};
const fileIn = ({ again, tests, sonar, file, content }) => withDefaults(again ?? file ?? tests ?? sonar ?? content);

function describeFlight({ tools, answers, maxRepairs }) {
  const steps = Object.keys(DESCRIPTIONS).map((id) => toolStep(id, tools[id], ARGUMENTS[id] && { arguments: ARGUMENTS[id] }));
  const { workflow } = defineWorkflow({
    id: 'flight',
    name: 'Redeye flight',
    steps: [...steps, ...answers],
    entryNodeIds: ['inspector-head'],
    outputNodeId: 'tower-debrief',
    edges: [
      ...ROUTES.map(([from, next, to]) => workflowEdge(from, to, { condition: { path: 'output.content.next', equals: next } })),
      ...DEBRIEFED.map((from) => workflowEdge(from, 'tower-debrief', { kind: 'fallback' })),
      workflowEdge('navigator', 'navigator-plan'),
      workflowEdge('reviewer', 'reviewer-ruling'),
      workflowLoopEdge('tower-debrief', 'navigator-brief', {
        until: { path: 'output.content.next', equals: 'done' }, maxPasses: Math.max(1, maxRepairs),
      }),
    ],
  });
  return workflow;
}

/** The newest file in a checkpoint: the output of the last crew step in it. */
function fileOf(checkpoint) {
  const file = outputIn(checkpoint, (content) => content?.flight);
  return file && withDefaults(file);
}

/**
 * Flies one PR through the crew. `recall` finds lessons of earlier flights, and `readLog` returns the events that
 * are in the log already. Without `scanSecrets` a repair counts as not scanned. `formatFiles` is needed for `target.format`.
 */
export function createCrew({
  config, scrub, stateDir, shiftDir, imageId = null, log, git, github, sonar, runTests, formatFiles, mechanic, thinker,
  scanSecrets = async () => null, recall = async () => [], readLog = () => [], effects = { note() {} },
  traceOf = () => undefined, budget = createBudget({ limits: config.budget, log }),
}) {
  const folderOf = ({ id }) => join(shiftDir, 'flights', id);
  const parts = {
    config, scrub, stateDir, imageId, log, git, github, sonar, runTests, formatFiles, mechanic, scanSecrets, recall, effects, budget,
  };
  const inspector = createInspector(parts);
  const navigator = createNavigator(parts);
  const repairs = createRepairs(parts);
  const dispatcher = createDispatcher(parts);
  const work = {
    'inspector-head': inspector.head,
    'inspector-rerun': inspector.rerun,
    'inspector-base': inspector.baseline,
    'inspector-checks': inspector.checks,
    'inspector-layout': createFormatter({ ...parts, noteOf: (flight) => join(folderOf(flight), 'layout.json') }),
    'navigator-brief': navigator.brief,
    'navigator-plan': navigator.plan,
    'mechanic-order': repairs.order,
    'mechanic-repair': repairs.repair,
    'mechanic-guard': repairs.guard,
    'inspector-proof': inspector.proof,
    'reviewer-ruling': dispatcher.ruling,
    'dispatcher-push': dispatcher.push,
    'dispatcher-open': dispatcher.open,
    'dispatcher-gate': dispatcher.gate,
    'dispatcher-verify': dispatcher.verify,
    'dispatcher-comment': dispatcher.comment,
    'tower-debrief': debrief(config),
  };
  const steps = Object.fromEntries(Object.entries(DESCRIPTIONS).map(([id, description]) =>
    [id, { description, work: (input) => work[id](fileIn(input), input.answer) }]));
  const agents = {
    navigator: textAgent('navigator', 'Navigator', NAVIGATOR, thinker),
    reviewer: textAgent('reviewer', 'Reviewer', REVIEWER, thinker),
  };
  const logHandoff = createHandoffLog({ log, readLog });
  const saved = (flight) => fileOf(readCheckpoint(folderOf(flight)));

  async function clearTrees({ id }) {
    for (const name of [id, `${id}-proof`]) {
      await git.remove(name).catch((error) => log('tower', 'cleanup-failed', { flight: id, error }));
    }
  }

  /** Resolves to the finished file; rejects with what stopped the flight, which can then be flown on later. */
  async function fly(flight) {
    const noteFlight = (agent, event, data) => log(agent, event, { flight: flight.id, ...data });
    const checkpoint = await runDurably({
      dir: folderOf(flight),
      runId: flight.id,
      thinker: budget.counted(thinker, flight.id),
      agents: Object.values(agents),
      steps,
      input: { content: openFile(flight) },
      trace: traceOf(flight.id),
      describe({ tools, trouble }) {
        const answers = [
          answerStep(agents.navigator, { inputFrom: 'nodes.navigator-brief.content.request', trouble, log: noteFlight }),
          answerStep(agents.reviewer, { inputFrom: 'nodes.inspector-proof.content.request', trouble, log: noteFlight }),
        ];
        return describeFlight({ tools, answers, maxRepairs: config.maxRepairs });
      },
      onEvent({ kind, nodeId, step }) {
        if (kind === 'workflow.step.started') noteFlight(nodeId, 'step-start');
        if (kind !== 'workflow.step.finished') return;
        noteFlight(nodeId, 'step-done', { next: step.output?.content?.next });
        logHandoff(nodeId, step.output?.content);
      },
    });
    await clearTrees(flight);
    return fileOf(checkpoint);
  }

  return { fly, progress: (flight) => saved(flight) ?? openFile(flight), clearTrees };
}
