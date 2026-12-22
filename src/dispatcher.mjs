import { resolve } from 'node:path';
import { end, go, refuse, remote } from './flight.mjs';
import { describeCondition, describeIssue, fixPullRequest, landedComment, MAX_ISSUES, readReview } from './orders.mjs';

/** Applies the Reviewer's answer and publishes what it approved. */
export function createDispatcher({ config, git, github, sonar }) {
  const branchOf = ({ id }) => `redeye/${id}`;

  function ruling(file, answer) {
    const review = readReview(answer);
    if (!review) return end(file, 'diverted', 'The Reviewer gave no clear answer about the repair.');
    if (!review.honest) return refuse(file, 'Reviewer', [`The Reviewer refused it: ${review.reason}`]);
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
    const { flight, failures, issues, ran, stillRed, repairs, commit } = file;
    const text = fixPullRequest({ number: flight.number, failures, issues, ran, stillRed, session: repairs.at(-1).session });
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
    return refuse({ ...file, ...known }, 'Dispatcher', reasons.slice(0, MAX_ISSUES));
  }

  async function comment(file) {
    const { id, number } = file.flight;
    await remote('GitHub', () => github.commentOnce({ number, marker: id, body: landedComment(file) }));
    return end(file, 'landed', file.why);
  }

  return { ruling, push, open, gate, comment };
}
