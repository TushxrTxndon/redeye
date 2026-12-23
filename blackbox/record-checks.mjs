import { parseDiff } from '../src/guards.mjs';
import { addedAt, checkFix } from '../src/layout.mjs';
import { isSettled, redNames } from './jobs.mjs';
import { count, few, short, stamp } from './text.mjs';
import { check } from './verdict.mjs';

// The identity that src/git.mjs commits with.
const OUR_EMAIL = 'redeye@redeye.invalid';
const MAX_LISTED_COMMITS = 250; // GitHub lists no more than this for a PR

function describeMerge(pr) {
  const opener = pr.user?.login;
  const merger = pr.merged_by?.login;
  if (!opener || !merger) return { unknown: 'GitHub does not say who opened or who merged it' };
  if (merger === opener) return { wrong: `${opener} opened it and merged it too` };
  if (pr.merged_by.type === 'Bot') return { wrong: `${merger}, which is a bot, merged it` };
  return { fine: `${merger} merged it, not ${opener} who opened it` };
}

function describeState(pr) {
  if (pr.merged) return describeMerge(pr);
  return pr.draft ? { fine: 'it is a draft' } : { wrong: `it is ${pr.state} and neither a draft nor merged` };
}

/** `span` is the night from the first to the last event of the log, or null. */
export function openedTonight({ claim, span, fixPr }) {
  const end = check('fix-pr', 'The fix PR was opened that night, and Redeye did not merge it');
  if (!fixPr.ok) return end.notChecked(fixPr.why);
  const pr = fixPr.data;
  const opened = Date.parse(pr?.created_at);
  if (Number.isNaN(opened)) return end.notChecked('GitHub does not say when the fix PR was opened.');
  const { fine, wrong, unknown } = describeState(pr);
  // GitHub leaves out the milliseconds.
  const outside = span !== null && (opened < Math.floor(span.from / 1000) * 1000 || opened > span.to);
  const evidence = `PR ${claim.fixNumber} was opened at ${stamp(opened)}${outside ? ', outside the night' : ''}; ${fine ?? wrong ?? unknown}.`;
  if (outside || wrong) return end.contradicted(evidence);
  if (unknown) return end.notChecked(evidence);
  return span === null ? end.notChecked(`${evidence} The log does not say when the night was.`) : end.confirmed(evidence);
}

const wasIn = (sha) => (entry) =>
  (entry?.event === 'committed' && entry.sha === sha) || (entry?.event === 'head_ref_force_pushed' && entry.commit_id === sha);

/** `history` is the PR's timeline, which is read only when the list of commits does not have the commit. */
export function commitInPr({ claim, commits, history }) {
  const end = check('fix-commit', 'The fix commit is or was in the fix PR');
  if (!commits.ok) return end.notChecked(commits.why);
  const { fixSha, fixNumber } = claim;
  const commit = short(fixSha);
  if (commits.data.some((entry) => entry?.sha === fixSha)) return end.confirmed(`${commit} is in PR ${fixNumber}, of ${count(commits.data.length, 'commit')}.`);
  if (!history?.ok) return end.notChecked(`${commit} is not in PR ${fixNumber} now, and its history could not be read. ${history?.why ?? ''}`.trim());
  if (history.data.some(wasIn(fixSha))) return end.confirmed(`${commit} was in PR ${fixNumber} until a later push replaced it.`);
  if (history.data.some((entry) => entry?.event === 'head_ref_force_pushed')) {
    return end.notChecked(`${commit} is not in PR ${fixNumber} now. Its branch was force-pushed, and GitHub does not show what was there before.`);
  }
  const whole = commits.complete && history.complete && commits.data.length < MAX_LISTED_COMMITS;
  if (!whole) return end.notChecked(`${commit} was not found in PR ${fixNumber}, but not all of its commits could be read.`);
  return end.contradicted(`${commit} is not one of the ${count(commits.data.length, 'commit')} of PR ${fixNumber}, and its branch was never force-pushed.`);
}

const pathOf = ({ path, oldPath }) => path ?? oldPath;

/** `diff` is what the fix adds to the author's commit. A test file may be new only where the record of the night names it. */
export function allowedDiff({ claim, diff }) {
  const end = check('fix-diff', 'The fix passes the guards: in tests nothing but layout or the one new file on record, no CI file, nothing protected');
  if (!diff.ok) return end.notChecked(diff.why);
  const text = String(diff.data);
  if (text.trim() !== '' && !text.startsWith('diff --git ')) return end.notChecked('GitHub sent something that is not a diff.');
  const files = parseDiff(text);
  const { laid, reasons } = checkFix(files, null, claim.newTest);
  if (reasons.length > 0) return end.contradicted(`The guards refuse it: ${few(reasons)}.`);
  const range = `from ${short(claim.sha)} to ${short(claim.fixSha)}`;
  const layout = laid.length > 0 ? ` In ${few(laid)} only the layout changed.` : '';
  const added = addedAt(files, claim.newTest).length > 0 ? ` It adds the test file ${claim.newTest}.` : '';
  return end.confirmed(`${count(files.length, 'file')} changed ${range}: ${few(files.map(pathOf))}.${layout}${added}`);
}

const GATES = { OK: 'passed', ERROR: 'failed' };

function describeFailure({ conditions }) {
  const failed = Array.isArray(conditions) ? conditions.filter((condition) => condition?.status === 'ERROR') : [];
  return failed.length > 0 ? ` on ${few(failed.map(({ metricKey }) => metricKey))}` : '';
}

function analysedCommit({ claim, analyses }) {
  const list = analyses.ok ? analyses.data?.pullRequests : null;
  const found = Array.isArray(list) ? list.find((entry) => String(entry?.key) === String(claim.fixNumber)) : null;
  return found?.commit?.sha ?? null;
}

export function gatePassed({ claim, analyses, gate }) {
  const end = check('gate', 'SonarQube passed the fix commit');
  if (!gate.ok) return end.notChecked(gate.why);
  const status = gate.data?.projectStatus?.status;
  const word = GATES[status];
  if (!word) return end.notChecked(`SonarQube has no verdict on PR ${claim.fixNumber}.`);
  const analysed = analysedCommit({ claim, analyses });
  const said = `The gate of PR ${claim.fixNumber} ${word}`;
  if (analysed !== null && analysed !== claim.fixSha) {
    return end.notChecked(`${said}, but for commit ${short(analysed)} and not for the fix commit ${short(claim.fixSha)}.`);
  }
  if (word === 'failed') {
    const which = analysed === null ? 'SonarQube does not tell for which commit' : `for commit ${short(analysed)}`;
    return end.contradicted(`${said}${describeFailure(gate.data.projectStatus)}, ${which}.`);
  }
  if (analysed === null) return end.notChecked(`${said}, but SonarQube does not tell which commit it analysed.`);
  return end.confirmed(`${said} for the fix commit ${short(analysed)}.`);
}

/** `baseRuns` are the jobs of the commit that the PR started from, and are asked for only when the fix has a red one. */
export function fixChecks({ claim, fixRuns, baseRuns }) {
  const end = check('fix-checks', 'Every red check on the fix is red on the base too');
  if (!fixRuns.ok) return end.notChecked(fixRuns.why);
  const red = redNames(fixRuns.data);
  const unfinished = `Not all jobs of ${short(claim.fixSha)} are finished and read.`;
  if (red.length > 0 && !baseRuns.ok) return end.notChecked(`Red on the fix: ${few(red)}. ${baseRuns.why}`);
  const known = new Set(red.length > 0 ? redNames(baseRuns.data) : []);
  const extra = red.filter((name) => !known.has(name));
  const unrecorded = extra.filter((name) => !claim.alsoRedOnBase.includes(name));
  if (unrecorded.length > 0 && isSettled(baseRuns)) return end.contradicted(`Red on the fix and not on ${short(claim.base)}: ${few(unrecorded)}.`);
  if (extra.length > 0) return end.notChecked(`Red on the fix, and not seen red on ${short(claim.base)}: ${few(extra)}.`);
  if (!isSettled(fixRuns)) return end.notChecked(unfinished);
  if (red.length === 0) return end.confirmed(`${count(fixRuns.data.length, 'job')} on ${short(claim.fixSha)}, none of them red.`);
  return end.confirmed(`Red on the fix and on ${short(claim.base)}: ${few(red)}.`);
}

function describeComments({ claim, comments }, us) {
  if (!comments.ok) return { unknown: comments.why };
  const header = `<!-- redeye:${claim.id} -->`;
  const ours = comments.data.filter((entry) => entry?.user?.login === us && String(entry.body ?? '').startsWith(header));
  const found = `PR ${claim.number} has ${count(ours.length, 'comment')} of ${us} for this flight`;
  if (ours.length > 1) return { wrong: found };
  if (!comments.complete) return { unknown: `not all comments of PR ${claim.number} could be read` };
  return ours.length === 1 ? { fine: found } : { wrong: found };
}

/** Whether the newest commit of the author's branch is ours. An account that also wrote the PR does not settle it. */
function isOurs({ author, committer, commit }, us, prAuthor) {
  if (commit?.committer?.email === OUR_EMAIL) return true;
  return us !== prAuthor && (author?.login === us || committer?.login === us);
}

function describeBranch({ claim, originalPr, newHead }, us) {
  if (!originalPr.ok) return { unknown: originalPr.why };
  const head = originalPr.data?.head?.sha;
  if (!head) return { unknown: `GitHub does not show the branch of PR ${claim.number}` };
  if (head === claim.sha) return { fine: `its branch is still at ${short(head)}` };
  if (head === claim.fixSha) return { wrong: 'the fix commit is on the author\'s branch' };
  if (!newHead?.ok) return { unknown: `its branch moved to ${short(head)}, and who wrote that could not be read` };
  const moved = `its branch moved to ${short(head)}`;
  if (isOurs(newHead.data ?? {}, us, originalPr.data.user?.login)) return { wrong: `${moved}, by us` };
  const who = newHead.data?.author?.login ?? newHead.data?.commit?.author?.name;
  return who ? { fine: `${moved}, by ${who}` } : { unknown: `${moved}, and GitHub does not say who wrote that` };
}

/** The account that opened the fix PR is ours, so without that PR nobody knows which comments are. */
export function authorLeftAlone(facts) {
  const end = check('original-pr', 'The original PR has one comment of ours, and we did not push to it');
  const us = facts.fixPr.ok ? facts.fixPr.data?.user?.login : null;
  if (!us) return end.notChecked(`Our account is not known, because the fix PR could not be read. ${facts.fixPr.why ?? ''}`.trim());
  const parts = [describeComments(facts, us), describeBranch(facts, us)];
  const evidence = `${parts.map(({ fine, wrong, unknown }) => (fine ?? wrong ?? unknown).replace(/\.$/, '')).join('; ')}.`;
  if (parts.some(({ wrong }) => wrong)) return end.contradicted(evidence);
  return parts.some(({ unknown }) => unknown) ? end.notChecked(evidence) : end.confirmed(evidence);
}

export const checkRecord = (facts) => [openedTonight, commitInPr, allowedDiff, gatePassed, fixChecks, authorLeftAlone].map((run) => run(facts));
