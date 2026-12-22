import { resolve } from 'node:path';
import { end, go, noteRepair, refuse, remote } from './flight.mjs';
import { describeCondition, describeIssue, fixPullRequest, landedComment, MAX_ISSUES, nameSome, readReview } from './orders.mjs';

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
    const { state, conditions = [], findings = [] } = await remote('SonarQube', () => sonar.waitForGate({ pullRequest: number, sha }));
    // The attempt keeps its own verdict, so that a refusal is still known after the next attempt.
    const judged = { ...noteRepair(file, { gate: { state, conditions, sha } }), gate: { state, conditions } };
    if (state === 'passed') {
      // A gate can pass with a finding left. The lines move with a repair, so only the rule and the file are compared.
      const left = (file.findings ?? []).filter(({ rule, path }) => findings.some((found) => found.rule === rule && found.path === path));
      const stillFound = [...new Set(left.map(({ rule, path }) => `${rule} in ${path}`))];
      const why = stillFound.length > 0 ? `${file.why} SonarQube still finds ${nameSome(stillFound)}.` : file.why;
      return go(judged, 'comment', { stillFound, why });
    }
    if (state !== 'failed') return end(judged, 'diverted', 'SonarQube gave no verdict on the fix PR.');
    const reasons = ['The SonarQube gate failed.', ...conditions.map(describeCondition), ...findings.map(describeIssue)];
    return refuse(judged, 'Dispatcher', reasons.slice(0, MAX_ISSUES));
  }

  async function comment(file) {
    const { id, number } = file.flight;
    await remote('GitHub', () => github.commentOnce({ number, marker: id, body: landedComment(file) }));
    return end(file, 'landed', file.why);
  }

  return { ruling, push, open, gate, comment };
}
