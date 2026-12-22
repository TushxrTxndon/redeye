import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { go, noteRepair, refuse } from './flight.mjs';
import { checkDiff, hasCredential, parseDiff, takesBack } from './guards.mjs';
import { clip, MAX_PR_DIFF, MAX_REVIEW_DIFF, workOrder } from './orders.mjs';
import { ProviderUnavailable } from './tirion.mjs';

const MAX_PATCH = 6000;

/** What a person may read of an attempt later. It is untrusted text: whatever prints it has to escape it. */
// Checked whole, because half a credential, cut at the end, would get past every later check.
const patchOf = (diff) => (hasCredential(diff) ? '' : diff.slice(0, MAX_PATCH));

/** The steps around the Mechanic, which is Tirion editing a checkout. */
export function createRepairs({ config, git, mechanic }) {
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
    const entry = {
      attempt, session, state, files: changed.length, lines, seconds, tokens, reasons: [], commit: null, patch: patchOf(diff),
    };
    return go(file, 'guard', { order: null, diff, repairs: [...file.repairs, entry] });
  }

  /** `git.commit` has nothing to commit when a run that was killed got that far; the worktree's HEAD is then that commit. */
  async function commitOnce(dir, id, message) {
    const sha = await git.commit(dir, message);
    return sha ?? (await readFile(resolve(config.workDir, 'mirror', 'worktrees', id, 'HEAD'), 'utf8')).trim();
  }

  async function guard(file) {
    const { id, number, sha } = file.flight;
    if (file.repairs.at(-1).state !== 'completed') return refuse(file, 'Mechanic', []);
    const reasons = checkDiff(parseDiff(file.diff));
    if (reasons.length > 0) return refuse(file, 'Mechanic', reasons);

    const commit = await commitOnce(treeOf(file), id, `Repair the failing checks of #${number}`);
    const committed = noteRepair(file, { commit });
    const pullRequest = await git.changes(file.base, sha);
    const { paths: kept } = await git.changes(file.base, commit);
    if (takesBack({ changed: pullRequest.paths, kept })) {
      return refuse(committed, 'Mechanic', ['It takes the pull request back instead of repairing it.']);
    }
    // All that the fix PR adds to the author's commit, which after a red gate is more than this attempt.
    const { text } = await git.changes(sha, commit);
    const whole = checkDiff(parseDiff(text));
    if (whole.length > 0) return refuse(committed, 'Mechanic', whole);
    if (text.length > MAX_REVIEW_DIFF) return refuse(committed, 'Mechanic', ['The diff is too long to be reviewed.']);
    // The Reviewer needs the pull request's own diff to see whether the repair undoes it.
    return go(committed, 'proof', { commit, diff: text, prDiff: clip(pullRequest.text, MAX_PR_DIFF) });
  }

  return { order, repair, guard };
}
