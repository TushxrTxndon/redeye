import { resolve } from 'node:path';
import { createCauses } from './causes.mjs';
import { end, go, noteRepair, refuse, remote } from './flight.mjs';
import { describeCondition, describeIssue, fixPullRequest, landedComment, MAX_ISSUES, nameSome, oneLine, readReview } from './orders.mjs';
import { addedTest } from './repairs.mjs';

const MOVED_ON = 'The author pushed a new commit or closed the PR.';
const CHANGED = 'Somebody changed the fix PR after it was checked, so Redeye does not recommend it.';
// How a check of GitHub can end without a result.
const FATES = new Map([['cancelled', 'was cancelled'], ['skipped', 'was skipped'], ['neutral', 'ended neutral'], ['stale', 'went stale']]);

const isCoverage = ({ metric }) => metric === 'new_coverage';

/** A share with one decimal, unless that would make a missed limit look met. */
function percent(share, limit) {
  const short = share.toFixed(1);
  return `${share < limit && Number(short) >= limit ? share : short}%`;
}

/**
 * Whose fault it is that too few new lines are tested, as { reason, isFinal }. `share` is that of the author's own pull request.
 * Null when the gate failed for anything else too, or when a number is missing. With `mayAddTest` Tirion can still write the test.
 */
function blameForCoverage(conditions, share, mayAddTest) {
  if (share === null || conditions.length !== 1 || !isCoverage(conditions[0])) return null;
  const [after, limit] = [conditions[0].actual, conditions[0].threshold].map((value) => Number.parseFloat(value));
  if (share < limit) {
    const reason = `SonarQube wants ${limit}% of the new lines tested. The author's change had ${percent(share, limit)} before the repair too. `
      + (mayAddTest ? 'It needs a test.' : 'It needs a test, and Redeye may not write one.');
    return { reason, isFinal: !mayAddTest };
  }
  if (share >= limit && after < limit) {
    const reason = `The repair lowered the tested share of the new lines from ${percent(share, limit)} to ${percent(after, limit)}. `
      + 'Do not restructure code that the tests do not reach.';
    return { reason, isFinal: false };
  }
  return null;
}

/** Why checks that ended without a result on the fix do not count as passed. */
function nothingVouches(silent) {
  const told = nameSome(silent, 5, ({ name, outcome }) => `${oneLine(name, 200)} ${FATES.get(outcome) ?? 'gave no result'}`);
  if (silent.length === 1) return `GitHub's check ${told} on the fix, so nothing vouches for it.`;
  return `GitHub's checks gave no result on the fix, so nothing vouches for it: ${told}.`;
}

/** Applies the Reviewer's answer and publishes what it approved. Text is scrubbed before it is cut, or half a secret could slip through. */
export function createDispatcher({ config, scrub, log, git, github, sonar, effects }) {
  const causes = createCauses({ agent: 'dispatcher', here: 'On the fix', baseBranch: config.target.base, scrub, log, github });
  const firstBranch = ({ id }) => `redeye/${id}`;
  // Not known before the first push, nor in the file of an older Redeye.
  const branchOf = ({ flight, fixBranch }) => fixBranch ?? firstBranch(flight);
  const isWanted = (flight) => remote('GitHub', () => github.isCurrent(flight));

  function ruling(file, answer) {
    const review = readReview(scrub(answer));
    if (!review) return end(file, 'diverted', 'The Reviewer gave no clear answer about the repair.');
    if (!review.honest) return refuse(file, 'Reviewer', [`The Reviewer refused it: ${review.reason}`]);
    return config.publish ? go(file, 'push') : end(file, 'cleared', file.why);
  }

  async function push(file) {
    const { flight, commit, repairs } = file;
    if (!await isWanted(flight)) return end(file, 'rebooked', MOVED_ON);
    const dir = resolve(config.workDir, 'trees', flight.id);
    // Another branch than asked for when an earlier night left its own there.
    const fixBranch = await remote('git push', () => git.push(dir, commit, firstBranch(flight), branchOf(file)));
    effects.note({ flight, stage: 'push', payload: { attempt: repairs.length, branch: fixBranch, sha: commit } });
    return go(file, 'open', { fixBranch });
  }

  async function open(file) {
    const { flight, failures, issues, ran, proofs, stillRed, repairs, commit } = file;
    const { by, session } = repairs.at(-1);
    const { layout = null } = file;
    const text = fixPullRequest({ flight, commit, ran, proofs, by, ...scrub({ failures, issues, stillRed, session, layout }) });
    const { number, url, state, isDraft, base } = await remote('GitHub', () => github.openFix({ branch: branchOf(file), ...text }));
    // A later attempt reuses the draft, unless a person pushed to its branch.
    if (file.fix?.number !== number) effects.note({ flight, stage: 'draft', payload: { attempt: repairs.length, number } });
    const newTest = addedTest(config, file);
    const fix = { number, url, sha: commit, ...(layout && { layout: layout.paths }), ...(newTest && { newTest }) };
    if (state !== 'OPEN') return end(file, 'diverted', `Somebody already ${state.toLowerCase()} the fix PR.`, { fix });
    if (!isDraft || base !== config.target.base) {
      return end(file, 'diverted', 'Somebody changed the fix PR, so Redeye leaves it alone.', { fix });
    }
    return go(file, 'gate', { fix });
  }

  /** The file with the tested share of the author's own pull request. It is asked for once, and kept also when nobody knows it. */
  async function withCoverage(file, conditions) {
    if (file.coverageBefore || !conditions.some(isCoverage)) return file;
    const { number, sha } = file.flight;
    return { ...file, coverageBefore: { share: await sonar.coverage({ pullRequest: number, sha }) } };
  }

  async function refusedByGate(judged, conditions, findings) {
    const file = await withCoverage(judged, conditions);
    const blame = blameForCoverage(conditions, file.coverageBefore?.share ?? null, Boolean(config.target.newTest));
    // Another attempt could not write the missing test either.
    if (blame?.isFinal) return end(refuse(file, 'Dispatcher', [blame.reason]), 'diverted', `${file.why} ${blame.reason}`.trim());
    const causes = blame ? [blame.reason] : conditions.map(describeCondition);
    return refuse(file, 'Dispatcher', ['The SonarQube gate failed.', ...causes, ...findings.map(describeIssue)].slice(0, MAX_ISSUES));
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
    return refusedByGate(judged, conditions, findings);
  }

  async function redOnBase() {
    const tip = await remote('GitHub', () => github.baseTip());
    const { failed } = await remote('GitHub', () => github.checksFor(tip));
    return { tip, failed };
  }

  /**
   * Why checks that are red on the fix send it back, or null, and which of them were compared with the base by their name only.
   * When one is red on the fix alone, nobody has to ask for the errors of the others.
   */
  async function judgeRed({ flight, fix }, failed) {
    if (failed.length === 0) return { reason: null, unchecked: [] };
    const base = await redOnBase();
    const own = failed.filter((name) => !base.failed.includes(name));
    if (own.length > 0) return { reason: `GitHub's checks are red on the fix, but not on the base: ${nameSome(scrub(own))}.` };
    const jobs = await causes.compareJobs({ id: flight.id, sha: fix.sha, tip: base.tip, names: failed });
    return { reason: causes.anotherReason(jobs), unchecked: jobs.filter(({ cause }) => !cause).map(({ name }) => name) };
  }

  /**
   * Waits for GitHub's own checks of the fix. Only what is red on the base too, and not for another reason, may be red there,
   * and what gave the author a result has to give one here too.
   */
  async function verify(file) {
    const { flight, fix } = file;
    const { names: expected, answered } = await remote('GitHub', () => github.checksFor(flight.sha));
    const { state, failed, silent } = await remote('GitHub', () => github.waitForChecks({ sha: fix.sha, expected }));
    if (state === 'timeout') return end(file, 'diverted', "GitHub's checks gave no verdict in time.");
    const { reason, unchecked } = await judgeRed(file, failed);
    if (reason) return refuse(file, 'Dispatcher', [reason]);
    const lost = silent.filter(({ name }) => answered.includes(name));
    if (lost.length > 0) return end(file, 'diverted', nothingVouches(scrub(lost)));
    return go(file, 'comment', { ci: { sha: fix.sha, alsoRedOnBase: failed, unchecked } });
  }

  async function comment(file) {
    const { flight, fix, repairs, stillRed, stillFound, ci } = file;
    const { id, number } = flight;
    // The gate and the checks take minutes, and a kill can add hours, in which people go on working.
    if (!await isWanted(flight)) return end(file, 'rebooked', MOVED_ON);
    if (!await remote('GitHub', () => github.isUntouched(fix))) return end(file, 'diverted', CHANGED);
    const body = landedComment({ ...file, ...scrub({ stillRed, stillFound, ci }) });
    const url = await remote('GitHub', () => github.commentOnce({ number, marker: id, body }));
    effects.note({ flight, stage: 'comment', payload: { attempt: repairs.length, url } });
    return end(file, 'landed', file.why);
  }

  return { ruling, push, open, gate, verify, comment };
}
