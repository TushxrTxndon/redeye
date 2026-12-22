import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
  agent,
  agentStep,
  AgentWorkflowRunner,
  createOmega,
  defineWorkflow,
  FileOmegaDurableTaskJournalStore,
  tool,
  toolStep,
  workflowEdge,
  workflowLoopEdge,
} from '@future-agi/omega-core';
import { readJson, writeAtomic } from './files.mjs';
import { checkDiff, parseDiff } from './guards.mjs';
import {
  clip, describeCondition, describeIssue, fixPullRequest, landedComment, MAX_REVIEW_DIFF, readReview, REVIEWER, reviewRequest, workOrder,
} from './orders.mjs';
import { ProviderUnavailable } from './tirion.mjs';
import { judge, proves } from './verdict.mjs';

const MAX_MESSAGES = 20;
const MAX_ISSUES = 50;
const MAX_SUPERSTEPS = 100;
const SONAR_CHECK = /sonar/i;
const CLEAN = { ran: 0, failed: [], messages: {}, error: null };

/** GitHub, SonarQube or the network failed. Not the PR's fault, so Tower tries the step again later. */
export class Unreachable extends Error {
  name = 'Unreachable';
}

async function remote(what, call) {
  try {
    return await call();
  } catch (error) {
    throw new Unreachable(`${what}: ${error.message}`, { cause: error });
  }
}

// Every step takes the flight's file, a plain JSON object, and returns a new one. `next` picks the edge to follow.
const go = (file, next, change = {}) => ({ ...file, ...change, next });
const end = (file, status, why, change = {}) => go(file, 'debrief', { ...change, status, why });

const FATES = { inherited: 'holding', flaky: 'turbulence', 'cannot-run': 'diverted' };

function openFile(flight) {
  return {
    flight, next: null, status: null, verdict: null, why: '', failures: [], messages: {}, issues: [], reasons: [],
    base: null, ran: null, head: null, rerun: null, repairs: [], fix: null, gate: null,
  };
}

function amendLastRepair(file, change) {
  return { repairs: file.repairs.with(-1, { ...file.repairs.at(-1), ...change }) };
}

/** This attempt does not count. The debrief decides whether there is another one. */
const refuse = (file, reasons) => go(file, 'debrief', { reasons, ...amendLastRepair(file, { reasons }) });

const messagesOf = (run, failures) =>
  Object.fromEntries(failures.slice(0, MAX_MESSAGES).map((id) => [id, clip(run.messages[id], 1000)]));

function createInspector({ config, stateDir, git, github, sonar, runTests }) {
  const { base: baseBranch, test, junit, sandbox, image } = config.target;
  const recipe = JSON.stringify([test, junit, sandbox, image]);

  async function testCommit(name, sha) {
    return runTests(await git.checkout(name, sha));
  }

  function settle(file, { verdict, failures, why }) {
    const known = { verdict, failures, why };
    if (verdict !== 'pr-fault') return end(file, FATES[verdict], why, known);
    if (config.maxRepairs === 0) return end(file, 'diverted', `${why} Repairs are switched off.`, known);
    return go(file, 'order', { ...known, messages: messagesOf(file.head, failures) });
  }

  async function head(file) {
    const { id, sha } = file.flight;
    await remote('git fetch', () => git.sync());
    const base = await git.mergeBase(sha, baseBranch);
    const run = await testCommit(id, sha);
    const seen = { ...file, base, head: run, ran: run.error ? null : run.ran };
    if (run.error) return settle(seen, judge({ head: run }));
    return go(seen, run.failed.length > 0 ? 'rerun' : 'checks');
  }

  async function rerun(file) {
    const run = await testCommit(file.flight.id, file.flight.sha);
    // Against a clean base, only a failure that shows in both runs is left over; then the base has to be run.
    const early = judge({ head: file.head, rerun: run, base: CLEAN });
    return early.verdict === 'pr-fault' ? go(file, 'baseline', { rerun: run }) : settle(file, early);
  }

  async function runBase(sha) {
    const path = join(stateDir, 'bases', `${sha}.json`);
    const known = readJson(path, null);
    if (known?.recipe === recipe) return known.run;
    const name = `base-${sha.slice(0, 12)}`;
    const { ran, failed, error } = await testCommit(name, sha);
    await git.remove(name);
    const run = { ran, failed, error };
    // A run that could not be used may work next time.
    if (!error) writeAtomic(path, JSON.stringify({ recipe, run }));
    return run;
  }

  async function baseline(file) {
    return settle(file, judge({ head: file.head, rerun: file.rerun, base: await runBase(file.base) }));
  }

  async function sonarProblems({ number, sha }) {
    const found = await remote('SonarQube', () => sonar.findings({ pullRequest: number }));
    const { conditions = [] } = await remote('SonarQube', () => sonar.gate({ pullRequest: number, sha }));
    return [...conditions.map(describeCondition), ...found.map(describeIssue)].slice(0, MAX_ISSUES);
  }

  /** Our run is green and GitHub is red. */
  async function checks(file) {
    const { failedChecks } = file.flight;
    const tip = await remote('GitHub', () => github.baseTip());
    const { failed } = await remote('GitHub', () => github.checksFor(tip));
    const own = failedChecks.filter((name) => !failed.includes(name));
    if (own.length === 0) {
      const why = `The tests pass here. These checks are red on ${baseBranch} too: ${failedChecks.join(', ')}.`;
      return end(file, 'holding', why, { verdict: 'inherited', base: tip });
    }
    const unexplained = `The tests pass here, so the failure of ${own.join(', ')} could not be reproduced.`;
    if (!config.sonar.project || !own.every((name) => SONAR_CHECK.test(name))) {
      return end(file, 'diverted', unexplained, { verdict: 'green' });
    }
    const issues = await sonarProblems(file.flight);
    const known = { verdict: 'gate', issues, why: 'Only the SonarQube gate fails.' };
    if (issues.length === 0) return end(file, 'diverted', 'The SonarQube check is red, but SonarQube names no problem.', known);
    if (config.maxRepairs === 0) return end(file, 'diverted', `${known.why} Repairs are switched off.`, known);
    return go(file, 'order', known);
  }

  /** Runs the tests on a fresh checkout of the commit that would be published, so nothing else can make them pass. */
  async function proof(file) {
    const { id } = file.flight;
    const after = await testCommit(`${id}-proof`, file.commit);
    const { ok, reasons } = proves({ before: file.head, after, target: file.failures });
    if (!ok) return refuse(file, reasons);
    const request = reviewRequest({ ...file, title: file.flight.title, diff: file.diff });
    return go(file, 'review', { ran: after.ran, request });
  }

  return { head, rerun, baseline, checks, proof };
}

function createMechanicSteps({ config, git, mechanic }) {
  /** Starts every attempt from a clean tree: the PR's head, or the fix that is already published. */
  async function order(file) {
    const { id, sha } = file.flight;
    await git.checkout(id, file.fix?.sha ?? sha);
    const text = workOrder({ ...file, changes: await git.changes(file.base, sha) });
    return go(file, 'repair', { order: text, commit: null, diff: null, request: null });
  }

  const treeOf = ({ flight }) => resolve(config.workDir, 'trees', flight.id);

  async function repair(file) {
    const dir = treeOf(file);
    const attempt = file.repairs.length + 1;
    const { state, session, seconds, tokens } = await mechanic.repair({ flight: file.flight, attempt, dir, order: file.order });
    if (state === 'unavailable') throw new ProviderUnavailable('Tirion could not reach its model');
    const diff = await git.diff(dir);
    const changed = parseDiff(diff);
    const lines = changed.reduce((sum, { added, removed }) => sum + added.length + removed.length, 0);
    const entry = { attempt, session, state, files: changed.length, lines, seconds, tokens, reasons: [] };
    return go(file, 'guard', { order: null, diff, repairs: [...file.repairs, entry] });
  }

  /** `git.commit` has nothing to commit when a run that was killed got that far; the worktree's HEAD is then that commit. */
  async function commitOnce(dir, id, message) {
    const sha = await git.commit(dir, message);
    return sha ?? (await readFile(resolve(config.workDir, 'mirror', 'worktrees', id, 'HEAD'), 'utf8')).trim();
  }

  async function guard(file) {
    const { id, number, sha } = file.flight;
    if (file.repairs.at(-1).state !== 'completed') return refuse(file, []);
    const reasons = checkDiff(parseDiff(file.diff));
    if (reasons.length > 0) return refuse(file, reasons);

    const commit = await commitOnce(treeOf(file), id, `Repair the failing checks of #${number}`);
    // All that the fix PR adds to the author's commit, which after a red gate is more than this attempt.
    const { text } = await git.changes(sha, commit);
    const whole = checkDiff(parseDiff(text));
    if (whole.length > 0) return refuse(file, whole);
    if (text.length > MAX_REVIEW_DIFF) return refuse(file, ['The diff is too long to be reviewed.']);
    return go(file, 'proof', { commit, diff: text });
  }

  return { order, repair, guard };
}

function createDispatcher({ config, git, github, sonar }) {
  const branchOf = ({ id }) => `redeye/${id}`;

  function ruling(file, answer) {
    const review = readReview(answer);
    if (!review) return end(file, 'diverted', 'The Reviewer gave no clear answer about the repair.');
    if (!review.honest) return refuse(file, [`The Reviewer refused it: ${review.reason}`]);
    return config.publish ? go(file, 'push') : end(file, 'cleared', file.why);
  }

  async function push(file) {
    const { flight, commit } = file;
    if (!await remote('GitHub', () => github.isCurrent(flight))) {
      return end(file, 'rebooked', 'The author pushed a new commit or closed the PR.');
    }
    await remote('git push', () => git.push(resolve(config.workDir, 'trees', flight.id), commit, branchOf(flight)));
    return go(file, 'open');
  }

  async function open(file) {
    const { flight, failures, issues, ran, repairs, commit } = file;
    const text = fixPullRequest({ number: flight.number, failures, issues, ran, session: repairs.at(-1).session });
    const { number, url, state } = await remote('GitHub', () => github.openFix({ branch: branchOf(flight), ...text }));
    const fix = { number, url, sha: commit };
    if (state !== 'OPEN') return end(file, 'diverted', `Somebody already ${state.toLowerCase()} the fix PR.`, { fix });
    return go(file, 'gate', { fix });
  }

  async function gate(file) {
    if (!config.sonar.project) return end(file, 'diverted', 'No SonarQube project is set, so nothing vouches for the fix PR.');
    const { number, sha } = file.fix;
    const { state, conditions = [] } = await remote('SonarQube', () => sonar.waitForGate({ pullRequest: number, sha }));
    const known = { gate: { state, conditions } };
    if (state === 'passed') return go(file, 'comment', known);
    if (state !== 'failed') return end(file, 'diverted', 'SonarQube gave no verdict on the fix PR.', known);
    const found = await remote('SonarQube', () => sonar.findings({ pullRequest: number }));
    const reasons = ['The SonarQube gate failed.', ...conditions.map(describeCondition), ...found.map(describeIssue)];
    return refuse({ ...file, ...known }, reasons.slice(0, MAX_ISSUES));
  }

  async function comment(file) {
    const { id, number } = file.flight;
    await remote('GitHub', () => github.commentOnce({ number, marker: id, body: landedComment(file) }));
    return end(file, 'landed', file.why);
  }

  return { ruling, push, open, gate, comment };
}

/** Ends the flight, or sends it round again. */
function debrief({ maxRepairs }) {
  return (file) => {
    if (file.status) return go(file, 'done');
    if (file.repairs.length < maxRepairs) return go(file, 'order');
    return go(file, 'done', { status: 'diverted', why: `${file.why} No repair was good enough.` });
  };
}

const STEPS = {
  'inspector-head': 'Runs the tests on the head of the PR',
  'inspector-rerun': 'Runs red tests again, to tell flaky ones',
  'inspector-base': 'Runs the tests on the base, to see who broke them',
  'inspector-checks': 'Compares red GitHub checks with those of the base',
  'mechanic-order': 'Prepares a clean tree and a work order',
  'mechanic-repair': 'Lets Tirion edit the tree',
  'mechanic-guard': 'Refuses edits that cheat, then commits the rest locally',
  'inspector-proof': 'Runs the tests on the commit',
  'reviewer-ruling': 'Applies the answer of the Reviewer',
  'dispatcher-push': 'Pushes the fix to its own branch',
  'dispatcher-open': 'Opens the draft PR',
  'dispatcher-gate': 'Waits for the SonarQube gate',
  'dispatcher-comment': 'Links the fix on the original PR',
  'tower-debrief': 'Ends the flight or orders another repair',
};
// [from, the step's `next`, to]. A step that asks for anything else goes to the debrief.
const ROUTES = [
  ['inspector-head', 'rerun', 'inspector-rerun'],
  ['inspector-head', 'checks', 'inspector-checks'],
  ['inspector-rerun', 'baseline', 'inspector-base'],
  ['inspector-base', 'order', 'mechanic-order'],
  ['inspector-checks', 'order', 'mechanic-order'],
  ['mechanic-order', 'repair', 'mechanic-repair'],
  ['mechanic-repair', 'guard', 'mechanic-guard'],
  ['mechanic-guard', 'proof', 'inspector-proof'],
  ['inspector-proof', 'review', 'reviewer'],
  ['reviewer-ruling', 'push', 'dispatcher-push'],
  ['dispatcher-push', 'open', 'dispatcher-open'],
  ['dispatcher-open', 'gate', 'dispatcher-gate'],
  ['dispatcher-gate', 'comment', 'dispatcher-comment'],
];
const DEBRIEFED = [
  'inspector-head', 'inspector-rerun', 'inspector-base', 'inspector-checks', 'mechanic-guard', 'inspector-proof',
  'reviewer-ruling', 'dispatcher-push', 'dispatcher-open', 'dispatcher-gate', 'dispatcher-comment',
];
// A step gets the output of the one before it. These need more than that.
const ARGUMENTS = {
  // On a later pass Omega still offers the loop's first step what came before the loop.
  'mechanic-order': {
    again: '{{nodes.tower-debrief.content}}', tests: '{{nodes.inspector-base.content}}', sonar: '{{nodes.inspector-checks.content}}',
  },
  'reviewer-ruling': { file: '{{nodes.inspector-proof.content}}', answer: '{{nodes.reviewer.content}}' },
};
const fileIn = ({ again, tests, sonar, file, content }) => again ?? tests ?? sonar ?? file ?? content;

function describeFlight(tools, reviewer, { maxRepairs, onNoAnswer }) {
  const review = agentStep('reviewer', reviewer, {
    inputFrom: 'nodes.inspector-proof.content.request',
    onError(error) {
      if (error.name === 'ProviderUnavailable') return undefined;
      onNoAnswer();
      return { update: { content: '' } };
    },
  });
  const steps = Object.keys(STEPS).map((id) => toolStep(id, tools[id], ARGUMENTS[id] && { arguments: ARGUMENTS[id] }));
  const { workflow } = defineWorkflow({
    id: 'flight',
    name: 'Redeye flight',
    steps: [...steps, review],
    entryNodeIds: ['inspector-head'],
    outputNodeId: 'tower-debrief',
    edges: [
      ...ROUTES.map(([from, next, to]) => workflowEdge(from, to, { condition: { path: 'output.content.next', equals: next } })),
      ...DEBRIEFED.map((from) => workflowEdge(from, 'tower-debrief', { kind: 'fallback' })),
      workflowEdge('reviewer', 'reviewer-ruling'),
      workflowLoopEdge('tower-debrief', 'mechanic-order', {
        until: { path: 'output.content.next', equals: 'done' }, maxPasses: Math.max(1, maxRepairs),
      }),
    ],
  });
  return workflow;
}

/** The newest file in a checkpoint: the output of the last crew step in it. */
function fileOf(checkpoint) {
  return checkpoint?.state.steps.findLast(({ output }) => output?.content?.flight)?.output.content ?? null;
}

/**
 * Flies one PR through the crew. A checkpoint is awaited after every step and a journal keeps the result of
 * each finished step, so a new process goes on with the step that was cut off and repeats none before it.
 */
export function createCrew({ config, stateDir, shiftDir, log, git, github, sonar, runTests, mechanic, thinker }) {
  const parts = { config, stateDir, git, github, sonar, runTests, mechanic };
  const inspector = createInspector(parts);
  const repairs = createMechanicSteps(parts);
  const dispatcher = createDispatcher(parts);
  const work = {
    'inspector-head': inspector.head,
    'inspector-rerun': inspector.rerun,
    'inspector-base': inspector.baseline,
    'inspector-checks': inspector.checks,
    'mechanic-order': repairs.order,
    'mechanic-repair': repairs.repair,
    'mechanic-guard': repairs.guard,
    'inspector-proof': inspector.proof,
    'reviewer-ruling': dispatcher.ruling,
    'dispatcher-push': dispatcher.push,
    'dispatcher-open': dispatcher.open,
    'dispatcher-gate': dispatcher.gate,
    'dispatcher-comment': dispatcher.comment,
    'tower-debrief': debrief(config),
  };
  const folderOf = ({ id }) => join(shiftDir, 'flights', id);
  const checkpointOf = (flight) => readJson(join(folderOf(flight), 'checkpoint.json'), null);

  function assemble(flight) {
    // Omega masks the errors of tools and agents, and Tower has to know what kind it was.
    const trouble = { error: null };
    const noting = (call) => async (...args) => {
      try {
        return await call(...args);
      } catch (error) {
        trouble.error = error;
        throw error;
      }
    };
    const tools = Object.fromEntries(Object.entries(STEPS).map(([id, description]) => [id, tool({
      name: id,
      description,
      inputSchema: { type: 'object', additionalProperties: true },
      // Without this Omega would refuse for good a step that was killed half-way. Each one is safe to repeat.
      annotations: { idempotent: true },
      execute: noting((input) => work[id](fileIn(input), input.answer)),
    })]));
    const provider = { ...thinker, generate: noting((request) => thinker.generate(request)) };
    const reviewer = agent({ id: 'reviewer', name: 'Reviewer', instructions: REVIEWER, model: provider.id, tools: [] });
    const onNoAnswer = () => log('reviewer', 'no-answer', { flight: flight.id, error: trouble.error });
    const workflow = describeFlight(tools, reviewer, { maxRepairs: config.maxRepairs, onNoAnswer });
    const app = createOmega({ providers: [provider], agents: [reviewer], tools: Object.values(tools) });

    const runner = new AgentWorkflowRunner({
      runtime: app.runtime,
      agents: [reviewer.spec],
      maxSupersteps: MAX_SUPERSTEPS,
      durability: 'sync',
      journal: { store: new FileOmegaDurableTaskJournalStore(join(folderOf(flight), 'journal.jsonl')), runId: flight.id },
      onCheckpoint(checkpoint) {
        // A failed step leaves the checkpoint before it in place, so it is resumed just like one that was killed.
        if (checkpoint.phase !== 'after_superstep') return;
        writeAtomic(join(folderOf(flight), 'checkpoint.json'), JSON.stringify(checkpoint));
      },
      onEvent({ kind, nodeId, step }) {
        if (kind === 'workflow.step.started') log(nodeId, 'step-start', { flight: flight.id });
        if (kind === 'workflow.step.finished') log(nodeId, 'step-done', { flight: flight.id, next: step.output?.content?.next });
      },
    });
    return { runner, workflow, trouble };
  }

  async function clearTrees({ id }) {
    for (const name of [id, `${id}-proof`]) {
      await git.remove(name).catch((error) => log('tower', 'cleanup-failed', { flight: id, error }));
    }
  }

  /** Resolves to the finished file; rejects with what stopped the flight, which can then be flown on later. */
  async function fly(flight) {
    const checkpoint = checkpointOf(flight);
    const saved = fileOf(checkpoint);
    if (saved?.next !== 'done') {
      const { runner, workflow, trouble } = assemble(flight);
      const input = { input: { content: openFile(flight) } };
      const { status, steps } = await (checkpoint ? runner.resume(workflow, input, { checkpoint }) : runner.run(workflow, input));
      if (status !== 'succeeded') throw trouble.error ?? new Error(steps.at(-1)?.error ?? 'the workflow stopped');
    }
    await clearTrees(flight);
    return fileOf(checkpointOf(flight));
  }

  return { fly, progress: (flight) => fileOf(checkpointOf(flight)) ?? openFile(flight), clearTrees };
}
